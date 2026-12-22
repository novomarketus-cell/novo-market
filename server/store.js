// Order store: every order change is one Firestore transaction that reads the order (and the products it
// touches), asks a planner from ./lifecycle.js what to write, and writes the order, the product stock,
// orders/{id}/events/{auto} and stockLog/{auto} together.
//
// Planners work in epoch ms. Stored orders keep createdAt, updatedAt, payDeadline and cancelledAt (and the
// `at` of events and stock log rows) as Firestore Timestamps; the store converts both ways.
// Server-only collections: orderCodes/{code} = { orderId }, orderRequests/{requestId} = { orderId, createdAt, expireAt },
// rateLimits (./rateLimit.js), stockLog.
import { randomBytes, randomInt as cryptoRandomInt } from "node:crypto";
import { Timestamp, FieldValue } from "firebase-admin/firestore";
import { cleanInput, planCreate, planCustomer, planAdmin, publicView, phoneDigitsOf, promoUsable, eventOf } from "./lifecycle.js";
import { planNote, planArchive, planNotice, planDelete, noticeFits } from "./orderMeta.js";
import { planRefund, planRefundCancel } from "./refunds.js";
import { noticeSubject, cleanBody, validEmail, testMailText, TEST_MAIL_TO } from "./notices.js";
import { makeCode, randomBody } from "./orderCode.js";
import { hitRate, hitRates, rateInTx, HOUR, LIMITS, ALL_MAIL_KEY } from "./rateLimit.js";
import { promoSnapshot } from "../src/totals.js";
import { fulfillMethodOf } from "../src/fulfill.js";

const TIME_FIELDS = ["createdAt", "updatedAt", "payDeadline", "cancelledAt"];
const STOCK_ADMIN_ACTIONS = new Set(["confirm", "cancel", "revive", "hold"]);
const STOCK_CUSTOMER_ACTIONS = new Set(["edit", "cancel"]);
const MAX_LINES = 100;
const MAX_TRACKING_ROWS = 500;
const MAX_TRACKING_LEN = 40;
const TRACKING_BATCH = 10;
const REQUEST_KEEP_MS = 7 * 86400000;

const fail = (code, detail) => (detail === undefined ? { ok: false, code } : { ok: false, code, detail });

// 43 characters, base64url of 32 random bytes.
export const newToken = () => randomBytes(32).toString("base64url");

// A string we can use as a Firestore document id. Anything else is treated as a document that does not exist.
export const safeId = id => typeof id === "string" && id.length > 0 && id.length <= 500 && !id.includes("/")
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

// Open unpaid orders with this email, and with this phone (compared as digits; old orders have no phoneDigits).
const openUnpaidFor = (snap, input) => {
  let byEmail = 0;
  let byPhone = 0;
  for (const doc of snap.docs) {
    const o = doc.data();
    if (o.email === input.email) byEmail += 1;
    if (phoneDigitsOf(o.phoneDigits || o.phone) === input.phoneDigits) byPhone += 1;
  }
  return Math.max(byEmail, byPhone);
};

// ---------- customer ----------

export const createOrder = async (db, raw, { now, ip = "unknown", randomInt = cryptoRandomInt } = {}) => {
  const c = cleanInput(raw);
  if (!c.ok) return c;
  const input = c.input;
  // Every attempt counts against the caller's IP. The email's counter (below) counts only orders that were made,
  // so failed requests in someone else's name cannot lock that email out.
  if (!(await hitRate(db, `order:ip:${ip}`, LIMITS.orderPerIp, HOUR, now))) return fail("rate_limited");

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
      return { ok: true, orderId: prevId, token: o.token, view: publicView(o, now) };
    }

    const emailRate = await rateInTx(tx, db, `order:email:${input.email}`, LIMITS.orderPerEmail, HOUR, now);
    if (!emailRate.allowed) return fail("rate_limited");

    // All unpaid orders (one equality filter, no composite index), matched here by email or phone digits.
    const unpaid = await tx.get(db.collection("orders").where("status", "==", "pending_payment").select("email", "phone", "phoneDigits"));
    const openUnpaid = openUnpaidFor(unpaid, input);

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
    tx.set(reqRef, { orderId: orderRef.id, createdAt: Timestamp.fromMillis(now), expireAt: Timestamp.fromMillis(now + REQUEST_KEEP_MS) });
    writePlan(tx, db, orderRef, plan);
    emailRate.commit();
    return { ok: true, orderId: orderRef.id, token, view: publicView(plan.order, now) };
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

// Inside a transaction that has read the order: reads the products the move needs, plans, writes.
const runAdmin = async (tx, db, ref, order, action, payload, now) => {
  const products = await readProducts(tx, db, STOCK_ADMIN_ACTIONS.has(action) ? itemIds(order.items) : []);
  const p = { ...(payload && typeof payload === "object" ? payload : {}) };
  if (action === "reissueLink") p.token = newToken();
  const plan = planAdmin(order, action, p, products, now);
  if (!plan.ok) return plan;
  tx.update(ref, toStore(plan.patch));
  writePlan(tx, db, ref, plan);
  return action === "reissueLink" ? { ok: true, token: p.token } : { ok: true };
};

export const adminAction = async (db, orderId, action, payload, now) => {
  if (!safeId(orderId)) return fail("not_found");
  return db.runTransaction(async tx => {
    const ref = db.doc(`orders/${orderId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not_found");
    return runAdmin(tx, db, ref, fromStore(snap.data()), action, payload, now);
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
    const hasFlavors = Array.isArray(prod.variants) && prod.variants.length > 0;
    // A product with flavors keeps its stock per flavor: the product-wide stock is not what orders use.
    if (hasFlavors && !variant) return fail("bad_input", { field: "variant" });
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

// One tracking row for one order, in one transaction, decided on the order's status as it is now:
// confirmed / preparing -> ship (kind "shipped"); shipped / delivered -> only the number changes
// (setTracking, kind "tracking_updated"; the same number writes nothing, kind "unchanged"); others -> bad_transition.
const trackOrder = (db, orderId, trackingNum, now) => db.runTransaction(async tx => {
  const ref = db.doc(`orders/${orderId}`);
  const snap = await tx.get(ref);
  if (!snap.exists) return fail("not_found");
  const order = fromStore(snap.data());
  // Only a parcel has a tracking number: an order picked up or brought by the shop, whether it was ordered that way
  // or switched to it, is never marked shipped by a number in the file.
  if (["confirmed", "preparing", "shipped", "delivered"].includes(order.status) && fulfillMethodOf(order) !== "delivery") return fail("not_parcel");
  if (order.status === "confirmed" || order.status === "preparing") {
    const r = await runAdmin(tx, db, ref, order, "ship", { trackingNum }, now);
    return r.ok ? { ok: true, kind: "shipped" } : r;
  }
  if (order.status === "shipped" || order.status === "delivered") {
    if ((order.trackingNum || "") === trackingNum) return { ok: true, kind: "unchanged" };
    const r = await runAdmin(tx, db, ref, order, "setTracking", { trackingNum }, now);
    return r.ok ? { ok: true, kind: "tracking_updated" } : r;
  }
  return fail("bad_transition");
});

// Tracking CSV rows [{ orderNum, trackingNum }], like the admin page's upload. matched lists
// { orderNum, kind } in row order; skipped lists { orderNum, reason }: not_found, ambiguous (two orders share
// the number), duplicate_row (the number came earlier in this upload), tracking_too_long (over 40 characters,
// never cut), bad_input (an empty cell), or not_parcel (not a parcel:
// picked up or brought by the shop), or the planner's code (bad_transition for unpaid or cancelled orders).
export const applyTracking = async (db, rows, now) => {
  if (!Array.isArray(rows) || rows.length > MAX_TRACKING_ROWS) return fail("bad_input", { field: "rows" });
  const seen = new Set();
  const plan = rows.map(row => {
    const orderNum = typeof row?.orderNum === "string" ? row.orderNum.trim().slice(0, 40) : "";
    const trackingNum = typeof row?.trackingNum === "string" ? row.trackingNum.trim() : "";
    if (!orderNum || !trackingNum) return { orderNum, reason: "bad_input" };
    if (seen.has(orderNum)) return { orderNum, reason: "duplicate_row" };
    seen.add(orderNum);
    if (trackingNum.length > MAX_TRACKING_LEN) return { orderNum, reason: "tracking_too_long" };
    return { orderNum, trackingNum };
  });
  const one = async item => {
    if (item.reason) return item;
    const { orderNum, trackingNum } = item;
    let s = await db.collection("orders").where("orderNum", "==", orderNum).limit(2).get();
    // An old order keeps its own orderNum and also has the short code the customer sees: either one finds it.
    if (s.empty) s = await db.collection("orders").where("code", "==", orderNum).limit(2).get();
    if (s.empty) return { orderNum, reason: "not_found" };
    if (s.size > 1) return { orderNum, reason: "ambiguous" };
    const r = await trackOrder(db, s.docs[0].id, trackingNum, now);
    return r.ok ? { orderNum, kind: r.kind, id: s.docs[0].id } : { orderNum, reason: r.code };
  };
  const matched = [];
  const skipped = [];
  const newlyNumbered = []; // order ids, in row order
  for (let i = 0; i < plan.length; i += TRACKING_BATCH) {
    const results = await Promise.all(plan.slice(i, i + TRACKING_BATCH).map(one));
    for (const r of results) {
      if (r.reason) { skipped.push(r); continue; }
      const { id, ...row } = r;
      matched.push(row);
      if (row.kind !== "unchanged") newlyNumbered.push(id);
    }
  }
  return { ok: true, matched, skipped, ...(newlyNumbered.length ? { newlyNumbered } : {}) };
};

// ---------- owner extras: note, archive, notice record, delete, notice e-mail ----------
// None of these touch status, stock, money or updatedAt. Fields: adminNote, archived, archivedAt, notices.

const MAX_DELETE_EVENTS = 500;

// Runs fn(order, ref, tx) inside a transaction on one order; plain refusals come back as they are.
const onOrder = (db, orderId, fn) => {
  if (!safeId(orderId)) return fail("not_found");
  return db.runTransaction(async tx => {
    const ref = db.doc(`orders/${orderId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not_found");
    return fn(fromStore(snap.data()), ref, tx);
  });
};

export const setAdminNote = (db, orderId, raw) => onOrder(db, orderId, (order, ref, tx) => {
  const r = planNote(order, raw);
  if (!r.ok) return r;
  tx.update(ref, { adminNote: r.note === "" ? FieldValue.delete() : r.note });
  return { ok: true };
});

export const archiveOrder = (db, orderId, archived, now) => onOrder(db, orderId, (order, ref, tx) => {
  const r = planArchive(order, archived, now);
  if (!r.ok) return r;
  tx.update(ref, r.patch.archivedAt === null ? r.patch : { ...r.patch, archivedAt: Timestamp.fromMillis(r.patch.archivedAt) });
  return { ok: true };
});

// Permanent delete: the order, its history events, its kept PDFs (./orderFiles.js) and its short code. The stock log keeps its rows (they only name the order id).
// A one-line record (order number, status, time; no customer data) stays in the server-only collection deletedOrders.
export const deleteOrder = (db, orderId, now) => onOrder(db, orderId, async (order, ref, tx) => {
  const events = await tx.get(ref.collection("events").limit(MAX_DELETE_EVENTS + 1));
  if (events.size > MAX_DELETE_EVENTS) return fail("not_deletable");
  const r = planDelete(order, events.docs.map(d => d.data().type));
  if (!r.ok) return r;
  // select(): the references only, not the bytes. One transaction writes at most 500 documents.
  const files = await tx.get(ref.collection("files").select().limit(MAX_DELETE_EVENTS));
  if (events.size + files.size >= MAX_DELETE_EVENTS - 5) return fail("not_deletable");
  for (const d of [...events.docs, ...files.docs]) tx.delete(d.ref);
  if (typeof order.code === "string" && safeId(order.code)) tx.delete(db.doc(`orderCodes/${order.code}`));
  tx.delete(ref);
  tx.set(db.collection("deletedOrders").doc(), { orderNum: order.orderNum ?? null, status: order.status, at: Timestamp.fromMillis(now) });
  return { ok: true };
});

// A refund record (or its cancelling) and its history event, in one transaction. Nothing else on the order changes.
const writeRefund = (tx, ref, plan) => {
  if (plan.patch) tx.update(ref, plan.patch);
  for (const ev of plan.events || []) tx.set(ref.collection("events").doc(), rowToStore(ev));
};

export const addRefund = (db, orderId, payload, now) => onOrder(db, orderId, (order, ref, tx) => {
  const r = planRefund(order, payload, now);
  if (!r.ok) return r;
  writeRefund(tx, ref, r);
  return { ok: true, refundId: r.refund.id, ...(r.duplicate ? { duplicate: true } : {}) };
});

export const cancelRefund = (db, orderId, refundId, now) => onOrder(db, orderId, (order, ref, tx) => {
  const r = planRefundCancel(order, refundId, now);
  if (!r.ok) return r;
  writeRefund(tx, ref, r);
  return { ok: true };
});

// Adds the notice row and one history event to the order. Inside a transaction.
const recordNotice = (db, orderId, kind, method, now) => onOrder(db, orderId, (order, ref, tx) => {
  const r = planNotice(order, kind, method, now);
  if (!r.ok) return r;
  tx.update(ref, r.patch);
  tx.set(ref.collection("events").doc(), rowToStore(eventOf(now, "admin", "notice", order.status, order.status, { kind, method })));
  return { ok: true };
});

const NOTICE_DAY_MS = 86400000;
const mailFail = r => fail(r.code, r.detail);

// method "copy": only the record. method "email": one mail to the address saved on the order, recorded only after Resend accepted it.
export const sendNotice = async (db, mail, { orderId, kind, method, body } = {}, now) => {
  if (!["pay", "ship"].includes(kind)) return fail("bad_input", { field: "kind" });
  if (!["email", "copy"].includes(method)) return fail("bad_input", { field: "method" });
  if (!safeId(orderId)) return fail("not_found");
  const snap = await db.doc(`orders/${orderId}`).get();
  if (!snap.exists) return fail("not_found");
  const order = fromStore(snap.data());
  if (!noticeFits(order, kind)) return fail("bad_transition");
  if (method === "copy") {
    const r = await recordNotice(db, orderId, kind, "copy", now);
    return r.ok ? { ok: true, at: now } : r;
  }
  const text = cleanBody(body);
  if (text === null) return fail("bad_input", { field: "body" });
  if (!validEmail(order.email)) return fail("no_email");
  if (!mail.ready()) return fail("email_not_configured");
  if (!(await hitRates(db, [["notice:email:day", LIMITS.noticePerDay], [ALL_MAIL_KEY, LIMITS.mailPerDay]], NOTICE_DAY_MS, now))) return fail("rate_limited");
  const sent = await mail.send({ to: order.email, subject: noticeSubject(kind, order.lang === "en" ? "en" : "ko", order.orderNum), text });
  if (!sent.ok) return mailFail(sent);
  // The mail is out. If the record cannot be written the admin is told, so the mail is not sent twice by mistake.
  let recorded = true;
  try {
    const r = await recordNotice(db, orderId, kind, "email", now);
    recorded = r.ok;
  } catch { recorded = false; }
  return { ok: true, at: now, ...(recorded ? {} : { recorded: false }) };
};

// One test mail to the shop's own fixed address, at most LIMITS.testMailPerDay a day.
export const sendTestMail = async (db, mail, now) => {
  if (!mail.ready()) return fail("email_not_configured");
  if (!(await hitRates(db, [["notice:test:day", LIMITS.testMailPerDay], [ALL_MAIL_KEY, LIMITS.mailPerDay]], NOTICE_DAY_MS, now))) return fail("rate_limited");
  const sent = await mail.send({ to: TEST_MAIL_TO, subject: "[NOVO MARKET] Test mail", text: testMailText(now) });
  return sent.ok ? { ok: true } : mailFail(sent);
};
