// Order store: every order change is one Firestore transaction that reads the order (and the products it
// touches), asks a planner from ./lifecycle.js what to write, and writes the order, the product stock,
// orders/{id}/events/{auto} and stockLog/{auto} together.
//
// Planners work in epoch ms. Stored orders keep createdAt, updatedAt, payDeadline and cancelledAt (and the
// `at` of events and stock log rows) as Firestore Timestamps; the store converts both ways.
// Server-only collections: orderCodes/{code} = { orderId }, orderRequests/{requestId} = { orderId, createdAt },
// rateLimits (./rateLimit.js), stockLog.
import { randomBytes, randomInt as cryptoRandomInt } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { cleanInput, planCreate, planCustomer, planAdmin, publicView } from "./lifecycle.js";
import { makeCode, randomBody } from "./orderCode.js";
import { hitRate, HOUR, LIMITS } from "./rateLimit.js";
import { promoSnapshot } from "../src/totals.js";

const TIME_FIELDS = ["createdAt", "updatedAt", "payDeadline", "cancelledAt"];
const STOCK_ADMIN_ACTIONS = new Set(["confirm", "cancel", "revive", "hold"]);
const STOCK_CUSTOMER_ACTIONS = new Set(["edit", "cancel"]);
const MAX_LINES = 100;
const MAX_TRACKING_ROWS = 500;
const TRACKING_BATCH = 10;

const fail = (code, detail) => (detail === undefined ? { ok: false, code } : { ok: false, code, detail });

// 43 characters, base64url of 32 random bytes.
export const newToken = () => randomBytes(32).toString("base64url");

// A string we can use as a Firestore document id. Anything else is treated as a document that does not exist.
const safeId = id => typeof id === "string" && id.length > 0 && id.length <= 500 && !id.includes("/")
  && id !== "." && id !== ".." && !/^__.*__$/.test(id);

// Stored order -> plain order for the planners (times in ms).
const fromStore = data => {
  const o = { ...data };
  for (const k of TIME_FIELDS) if (o[k] && typeof o[k].toMillis === "function") o[k] = o[k].toMillis();
  return o;
};
// Planner output -> document fields (times as Timestamps).
const toStore = obj => {
  const o = { ...obj };
  for (const k of TIME_FIELDS) if (typeof o[k] === "number") o[k] = Timestamp.fromMillis(o[k]);
  return o;
};
const rowToStore = row => ({ ...row, at: typeof row.at === "number" ? Timestamp.fromMillis(row.at) : row.at });

// Epoch ms of a promo's expiresAt (number, Date, Timestamp, date string); null when empty, NaN when unreadable.
const msOf = t => {
  if (t == null || t === "") return null;
  if (typeof t === "number") return t;
  if (t instanceof Date) return t.getTime();
  if (typeof t === "string") return /^\d+$/.test(t) ? Number(t) : Date.parse(t);
  if (typeof t.toMillis === "function") return t.toMillis();
  return NaN;
};
// Same rule as planCreate: active, and not past a readable expiry.
const promoUsable = (p, now) => {
  if (!p || p.active !== true) return false;
  const exp = msOf(p.expiresAt);
  return exp == null || now <= exp;
};

const itemIds = items => (Array.isArray(items) ? items.map(it => it && it.id) : []);

// The products with these ids that exist: { id: data }. All reads come before any write.
const readProducts = async (tx, db, ids) => {
  const unique = [...new Set(ids.filter(safeId))];
  if (!unique.length) return {};
  const snaps = await tx.getAll(...unique.map(id => db.doc(`products/${id}`)));
  const out = {};
  for (const s of snaps) if (s.exists) out[s.id] = s.data();
  return out;
};

// Writes what a planner returned besides the order itself: product stock, the order's events, stock log rows.
const writePlan = (tx, db, orderRef, plan) => {
  for (const [id, w] of Object.entries(plan.writes || {})) tx.update(db.doc(`products/${id}`), w);
  for (const ev of plan.events || []) tx.set(orderRef.collection("events").doc(), rowToStore(ev));
  for (const row of plan.stockLog || []) tx.set(db.collection("stockLog").doc(), { ...rowToStore(row), orderId: orderRef.id });
};

// A free short code: five tries with a 4-digit body, then five with 5 digits; null when all are taken.
const pickCode = async (tx, db, randomInt) => {
  for (const len of [4, 5]) {
    const candidates = [...new Set(Array.from({ length: 5 }, () => makeCode(randomBody(len, randomInt))))];
    const snaps = await tx.getAll(...candidates.map(c => db.doc(`orderCodes/${c}`)));
    const free = snaps.find(s => !s.exists);
    if (free) return free.id;
  }
  return null;
};

const openUnpaidIn = snap => snap.docs.filter(d => d.data().status === "pending_payment").length;

// ---------- customer ----------

export const createOrder = async (db, raw, { now, ip = "unknown", randomInt = cryptoRandomInt } = {}) => {
  const c = cleanInput(raw);
  if (!c.ok) return c;
  const input = c.input;
  if (!(await hitRate(db, `order:ip:${ip}`, LIMITS.orderPerIp, HOUR, now))) return fail("rate_limited");
  if (!(await hitRate(db, `order:email:${input.email}`, LIMITS.orderPerEmail, HOUR, now))) return fail("rate_limited");

  const orderRef = db.collection("orders").doc();
  const token = newToken();
  return db.runTransaction(async tx => {
    // A retry of a request that already made an order gets that order back.
    const reqRef = db.doc(`orderRequests/${input.requestId}`);
    const req = await tx.get(reqRef);
    if (req.exists) {
      const prevId = req.data().orderId;
      const prev = safeId(prevId) ? await tx.get(db.doc(`orders/${prevId}`)) : null;
      if (!prev || !prev.exists || prev.data().email !== input.email) return fail("bad_input", { field: "requestId" });
      const o = fromStore(prev.data());
      return { ok: true, token: o.token, view: publicView(o, now) };
    }

    // Open unpaid orders with this email or this phone (status filtered here, so no composite index is needed).
    const orders = db.collection("orders");
    const [byEmail, byPhone] = await Promise.all([
      tx.get(orders.where("email", "==", input.email)),
      tx.get(orders.where("phone", "==", input.phone)),
    ]);
    const openUnpaid = Math.max(openUnpaidIn(byEmail), openUnpaidIn(byPhone));

    const products = await readProducts(tx, db, input.lines.map(l => l.id));
    let promo = null;
    if (input.promoCode && safeId(input.promoCode)) {
      const s = await tx.get(db.doc(`promos/${input.promoCode}`));
      promo = s.exists ? s.data() : null;
    }
    const code = await pickCode(tx, db, randomInt);
    if (!code) return fail("busy");

    const plan = planCreate({ input, products, promo, code, token, now, openUnpaid });
    if (!plan.ok) return plan;
    tx.set(orderRef, toStore(plan.order));
    tx.set(db.doc(`orderCodes/${code}`), { orderId: orderRef.id });
    tx.set(reqRef, { orderId: orderRef.id, createdAt: Timestamp.fromMillis(now) });
    writePlan(tx, db, orderRef, plan);
    return { ok: true, token, view: publicView(plan.order, now) };
  });
};

const byToken = (db, token) => db.collection("orders").where("token", "==", token).limit(1);

export const getView = async (db, token, now) => {
  if (typeof token !== "string" || !token) return null;
  const s = await byToken(db, token).get();
  return s.empty ? null : publicView(fromStore(s.docs[0].data()), now);
};

export const customerAction = async (db, token, action, payload, now) => {
  if (typeof token !== "string" || !token) return fail("not_found");
  const p = payload && typeof payload === "object" ? payload : {};
  if (Array.isArray(p.lines) && p.lines.length > MAX_LINES) return fail("bad_input", { field: "lines" });
  return db.runTransaction(async tx => {
    const s = await tx.get(byToken(db, token));
    if (s.empty) return fail("not_found");
    const ref = s.docs[0].ref;
    const order = fromStore(s.docs[0].data());
    const ids = STOCK_CUSTOMER_ACTIONS.has(action)
      ? [...itemIds(order.items), ...(Array.isArray(p.lines) ? p.lines.map(l => l && l.id) : [])]
      : [];
    const products = await readProducts(tx, db, ids);
    const plan = planCustomer(order, action, p, products, now);
    if (!plan.ok) return plan;
    tx.update(ref, toStore(plan.patch));
    writePlan(tx, db, ref, plan);
    return { ok: true, view: publicView({ ...order, ...plan.patch }, now) };
  });
};

export const checkPromo = async (db, code, now) => {
  const c = typeof code === "string" ? code.trim().toUpperCase() : "";
  if (!c || c.length > 40 || !safeId(c)) return null;
  const s = await db.doc(`promos/${c}`).get();
  if (!s.exists || !promoUsable(s.data(), now)) return null;
  const p = s.data();
  return promoSnapshot({ ...p, code: p.code || c });
};

// ---------- admin ----------

export const adminAction = async (db, orderId, action, payload, now) => {
  if (!safeId(orderId)) return fail("not_found");
  return db.runTransaction(async tx => {
    const ref = db.doc(`orders/${orderId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not_found");
    const order = fromStore(snap.data());
    const products = await readProducts(tx, db, STOCK_ADMIN_ACTIONS.has(action) ? itemIds(order.items) : []);
    const p = { ...(payload && typeof payload === "object" ? payload : {}) };
    if (action === "reissueLink") p.token = newToken();
    const plan = planAdmin(order, action, p, products, now);
    if (!plan.ok) return plan;
    tx.update(ref, toStore(plan.patch));
    writePlan(tx, db, ref, plan);
    return action === "reissueLink" ? { ok: true, token: p.token } : { ok: true };
  });
};

// The owner's stock change for one product or one flavor, by a delta. Logged with reason admin_adjust.
export const adjustStock = async (db, { productId, variant, delta } = {}, now, actor = "admin") => {
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) return fail("bad_input", { field: "delta" });
  if (variant != null && typeof variant !== "string") return fail("bad_input", { field: "variant" });
  if (!safeId(productId)) return fail("not_found");
  return db.runTransaction(async tx => {
    const ref = db.doc(`products/${productId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not_found");
    const prod = snap.data();
    let stock;
    if (variant) {
      const vs = Array.isArray(prod.variants) ? prod.variants.map(v => ({ ...v })) : [];
      const i = vs.findIndex(v => v.label === variant);
      if (i < 0) return fail("not_found");
      stock = (Number(vs[i].stock) || 0) + delta;
      if (stock < 0) return fail("would_go_negative");
      vs[i].stock = stock;
      tx.update(ref, { variants: vs });
    } else {
      stock = (Number(prod.stock) || 0) + delta;
      if (stock < 0) return fail("would_go_negative");
      tx.update(ref, { stock });
    }
    tx.set(db.collection("stockLog").doc(), {
      at: Timestamp.fromMillis(now), productId, variant: variant || null, delta, reason: "admin_adjust", actor, orderId: null,
    });
    return { ok: true, stock };
  });
};

// Tracking CSV rows [{ orderNum, trackingNum }]: ships the order with that orderNum. Like the admin page's
// upload, only confirmed and preparing orders ship (the planner's table); every other row is listed in
// skipped with not_found, ambiguous (two orders share the number), bad_input or the planner's code.
export const applyTracking = async (db, rows, now) => {
  if (!Array.isArray(rows) || rows.length > MAX_TRACKING_ROWS) return fail("bad_input", { field: "rows" });
  const one = async row => {
    const orderNum = typeof row?.orderNum === "string" ? row.orderNum.trim().slice(0, 40) : "";
    const trackingNum = typeof row?.trackingNum === "string" ? row.trackingNum.trim() : "";
    if (!orderNum || !trackingNum) return { orderNum, reason: "bad_input" };
    const s = await db.collection("orders").where("orderNum", "==", orderNum).limit(2).get();
    if (s.empty) return { orderNum, reason: "not_found" };
    if (s.size > 1) return { orderNum, reason: "ambiguous" };
    const r = await adminAction(db, s.docs[0].id, "ship", { trackingNum }, now);
    return r.ok ? null : { orderNum, reason: r.code };
  };
  let matched = 0;
  const skipped = [];
  for (let i = 0; i < rows.length; i += TRACKING_BATCH) {
    const results = await Promise.all(rows.slice(i, i + TRACKING_BATCH).map(one));
    for (const r of results) if (r) skipped.push(r); else matched += 1;
  }
  return { ok: true, matched, skipped };
};
