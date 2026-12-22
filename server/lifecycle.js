// Order lifecycle planners: input cleaning, create / customer / admin changes, and the customer's view of an order.
// Pure: every function takes plain objects (times in epoch ms) and returns what to write. The store (next batch)
// runs them inside one Firestore transaction and fills in ids.
//
// stockDeducted has three values: true (the order holds its stock), false (it explicitly does not), and
// missing (an old order; it may or may not have taken stock). A missing value blocks every move that would
// take or give back stock (needs_review) until the owner says which it is (markHeld / markNotHeld).
import { computeTotals, promoSnapshot } from "../src/totals.js";
import { getShipCost } from "../src/shipping.js";
import { planStock } from "./stock.js";
import { autoMailState } from "../src/autoMailRules.js";
import { METHODS, CHANGEABLE, fulfillMethodOf, methodsFor, missingFor } from "../src/fulfill.js";
import { activeRefunds } from "../src/refunds.js";

export const PAY_WINDOW_MS = 86400000;
export const MAX_OPEN_UNPAID = 2;

const ACTIVE = ["pending_payment", "payment_submitted", "confirmed", "preparing"];
const str = v => (typeof v === "string" ? v.trim() : "");
const bad = field => ({ ok: false, code: "bad_input", detail: { field } });
const fail = (code, detail) => (detail === undefined ? { ok: false, code } : { ok: false, code, detail });
const held = o => (o.stockDeducted === true ? "yes" : o.stockDeducted === false ? "no" : "unknown");
// Order items as stock lines. Anything that is not a readable line is passed on as it is, so planStock can name it.
const itemLines = items => (items == null ? [] : !Array.isArray(items) ? [null]
  : items.map(it => (it && typeof it === "object" ? { id: it.id, qty: it.qty, name: it.name, ...(it.variant ? { variant: it.variant } : {}) } : it)));
// Epoch ms from a number, Date, Firestore Timestamp, date string or digit string; null when empty, NaN when unreadable.
const toMs = t => {
  if (t == null || t === "") return null;
  if (typeof t === "number") return t;
  if (t instanceof Date) return t.getTime();
  if (typeof t === "string") return /^\d+$/.test(t) ? Number(t) : Date.parse(t);
  if (typeof t.toMillis === "function") return t.toMillis();
  return NaN;
};
const MAX_LINES = 100;

// A phone number as digits only, for comparing: a US number's leading country code 1 is dropped,
// so "(714) 555-0100", "714-555-0100" and "+1 714 555 0100" are all "7145550100".
export const phoneDigitsOf = phone => {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length === 11 && d[0] === "1" ? d.slice(1) : d;
};

// Whether a promo document can be used now: active === true and not past a readable expiry
// (no expiry when expiresAt is absent, null or empty; an unreadable expiry is refused).
export const promoUsable = (promo, now) => {
  if (!promo || promo.active !== true) return false;
  const expires = toMs(promo.expiresAt);
  return expires == null || now <= expires;
};
// A planStock refusal as the caller reports it: a line it cannot read needs a person, a short product is out_of_stock.
const stockFail = s => (s.issues.some(i => i.reason === "bad_qty") ? fail("needs_review") : fail("out_of_stock", { issues: s.issues }));

// Adds up lines for the same product and flavor into one (at the first one's place). Over 999 is bad_qty.
// A line whose qty is not an integer is left alone for computeTotals to name.
const mergeLines = lines => {
  const out = [];
  const at = new Map();
  for (const l of lines) {
    const key = JSON.stringify([l.id, l.variant || null]);
    const prev = at.get(key);
    if (prev && Number.isInteger(l.qty)) {
      if (prev.qty + l.qty > 999) return fail("bad_qty", { id: l.id });
      prev.qty += l.qty;
    } else {
      const line = { ...l };
      out.push(line);
      if (!prev && Number.isInteger(l.qty)) at.set(key, line);
    }
  }
  return { ok: true, lines: out };
};

// ---------- derived fields ----------

// Payment and fulfillment status, derived from status. A cancel keeps the payment state it had,
// except that a confirmed payment becomes refund_needed.
export const splitStatus = (status, prevPaymentStatus) => {
  switch (status) {
    case "pending_payment": return { paymentStatus: "unpaid", fulfillmentStatus: "none" };
    case "payment_submitted": return { paymentStatus: "submitted", fulfillmentStatus: "none" };
    case "confirmed": return { paymentStatus: "confirmed", fulfillmentStatus: "none" };
    case "preparing": return { paymentStatus: "confirmed", fulfillmentStatus: "preparing" };
    case "shipped": return { paymentStatus: "confirmed", fulfillmentStatus: "shipped" };
    case "delivered": return { paymentStatus: "confirmed", fulfillmentStatus: "delivered" };
    case "cancelled": return { paymentStatus: prevPaymentStatus === "confirmed" ? "refund_needed" : (prevPaymentStatus || "unpaid"), fulfillmentStatus: "cancelled" };
    default: return { paymentStatus: prevPaymentStatus || "unpaid", fulfillmentStatus: "none" };
  }
};

// The payment status an order has now; for an order written before the field existed, derived from its status.
const currentPaymentStatus = o => o.paymentStatus || (o.status && o.status !== "cancelled" ? splitStatus(o.status).paymentStatus : undefined);

// What the owner has to decide about an old order, from the stockDeducted field alone.
export const legacyReviewOf = o => {
  const h = held(o);
  if (h === "yes" || !ACTIVE.includes(o.status)) return null;
  if (h === "unknown") return "unknown";
  return o.status === "pending_payment" ? "unpaid" : "owed";
};

// One order history row. detail must stay small and never hold a name, address, phone, email or token.
export const eventOf = (at, actor, type, from, to, detail = {}) => ({ at, actor, type, from, to, detail });

// Stock log rows from planStock's deltas. The store adds orderId.
export const stockLogOf = (deltas, at, reason, actor) =>
  deltas.map(d => ({ at, productId: d.id, variant: d.variant, delta: d.delta, reason, actor }));

// ---------- input ----------

// Checks and normalizes the customer's order form. Returns { ok: true, input } or bad_input naming the field.
export const cleanInput = raw => {
  const r = raw && typeof raw === "object" ? raw : {};
  const name = str(r.name).toUpperCase();
  if (!name || name.length > 60) return bad("name");
  const phone = str(r.phone);
  if (phone.replace(/\D/g, "").length < 10 || phone.length > 20) return bad("phone");
  const email = str(r.email).toLowerCase();
  if (!email || email.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad("email");
  const igHandle = str(r.igHandle).replace(/^@+/, "");
  if (igHandle.length > 40) return bad("igHandle");
  const deliveryMethod = r.deliveryMethod;
  if (!METHODS.includes(deliveryMethod)) return bad("deliveryMethod");

  const pickup = deliveryMethod === "buena_park";
  const address = pickup ? "" : str(r.address).toUpperCase();
  const addr2 = pickup ? "" : str(r.addr2).toUpperCase(); // optional apt / suite / unit line; checked like the street
  const city = pickup ? "" : str(r.city).toUpperCase();
  const state = pickup ? "" : str(r.state).toUpperCase();
  // A parcel and an Irvine pickup need a full address with ZIP. The pickup's town is not checked: the admin page marks one outside Irvine.
  const full = deliveryMethod === "delivery" || deliveryMethod === "irvine_pickup";
  if (address.length > 100 || (full && !address)) return bad("address");
  if (addr2.length > 40) return bad("addr2");
  if (city.length > 60 || (full && !city)) return bad("city");
  if (state.length > 20 || (full && !state)) return bad("state");
  const zip = full ? str(r.zip) : "";
  if (full && !/^\d{5}$/.test(zip)) return bad("zip");
  const gateCode = deliveryMethod === "irvine" ? str(r.gateCode) : "";
  if (deliveryMethod === "irvine" && (!gateCode || gateCode.length > 30)) return bad("gateCode");

  const lang = r.lang === "en" ? "en" : "ko";
  const promoCode = str(r.promoCode).toUpperCase();
  if (promoCode.length > 40) return bad("promoCode");
  const requestId = typeof r.requestId === "string" ? r.requestId : "";
  if (!/^[A-Za-z0-9-]{16,64}$/.test(requestId)) return bad("requestId");
  const expectedTotal = r.expectedTotal;
  if (typeof expectedTotal !== "number" || !Number.isFinite(expectedTotal)) return bad("expectedTotal");
  if (!Array.isArray(r.lines) || r.lines.length > MAX_LINES || r.lines.some(l => !l || typeof l !== "object" || typeof l.id !== "string")) return bad("lines");
  const merged = mergeLines(r.lines.map(l => ({ id: l.id, qty: l.qty, ...(typeof l.variant === "string" && l.variant ? { variant: l.variant } : {}) })));
  if (!merged.ok) return merged;
  const lines = merged.lines;

  return { ok: true, input: { name, phone, phoneDigits: phoneDigitsOf(phone), email, igHandle, deliveryMethod, address, addr2, city, state, zip, gateCode, lang, promoCode, requestId, expectedTotal, lines } };
};

const totalsDetail = t => ({ subtotal: t.subtotal, discount: t.discount, shipping: t.shipping, total: t.total });
const differs = (a, b) => Math.abs(a - b) > 0.004;

// ---------- create ----------

// promo: the promo document looked up by input.promoCode, or null. openUnpaid: open unpaid orders with this email or phone.
export const planCreate = ({ input, products, promo, code, token, now, openUnpaid }) => {
  if (openUnpaid >= MAX_OPEN_UNPAID) return fail("too_many_open");
  let usePromo = null;
  if (input.promoCode) {
    if (!promoUsable(promo, now)) return fail("bad_promo");
    usePromo = promo;
  }
  const t = computeTotals({ products, lines: input.lines, promo: usePromo, deliveryMethod: input.deliveryMethod, zip: input.zip, lang: input.lang });
  if (!t.ok) return t;
  if (!t.shipKnown) return bad("zip");
  if (differs(t.total, input.expectedTotal)) return fail("total_changed", totalsDetail(t));
  const s = planStock(products, itemLines(t.items));
  if (!s.ok) return stockFail(s);

  const status = "pending_payment";
  const order = {
    orderNum: code, code, token, requestId: input.requestId, status,
    deliveryMethod: input.deliveryMethod, items: t.items,
    subtotal: t.subtotal, discount: t.discount, shipping: t.shipping, total: t.total,
    promo: promoSnapshot(usePromo),
    customer: { name: input.name, address: input.address, ...(input.addr2 ? { addr2: input.addr2 } : {}), city: input.city, state: input.state, zip: input.zip, gateCode: input.gateCode },
    phone: input.phone, phoneDigits: input.phoneDigits ?? phoneDigitsOf(input.phone), email: input.email, igHandle: input.igHandle, lang: input.lang,
    stockDeducted: true, payDeadline: now + PAY_WINDOW_MS,
    paymentMethod: null, senderName: null, trackingNum: "",
    createdAt: now, updatedAt: now, cancelledAt: null, cancelledBy: null, legacyReview: null,
    ...splitStatus(status),
  };
  return {
    ok: true, order, writes: s.writes,
    events: [eventOf(now, "customer", "create", null, status, { total: t.total })],
    stockLog: stockLogOf(s.deltas, now, "create", "customer"),
  };
};

export const isExpired = (order, now) => order.status === "pending_payment" && typeof toMs(order.payDeadline) === "number" && now > toMs(order.payDeadline);

// ---------- shared result builder ----------

// Wraps a patch with updatedAt, the derived statuses, one event and the stock log rows.
const done = (order, actor, type, patch, stock = null, detail = {}) => {
  const from = order.status;
  const to = patch.status || from;
  const next = { ...patch, ...splitStatus(to, currentPaymentStatus(order)), updatedAt: patch.updatedAt ?? null };
  // An order that carries a legacyReview keeps it in step with its new status, unless the move already set it.
  if (order.legacyReview != null && !("legacyReview" in patch)) next.legacyReview = legacyReviewOf({ ...order, ...patch });
  return {
    ok: true,
    patch: next,
    writes: stock ? stock.writes : {},
    events: [eventOf(patch.updatedAt, actor, type, from, to, detail)],
    stockLog: stock ? stockLogOf(stock.deltas, patch.updatedAt, type, actor) : [],
  };
};

const takeItems = (order, products) => planStock(products, itemLines(order.items));
const giveItems = (order, products) => planStock(products, [], itemLines(order.items));

// ---------- customer ----------

export const planCustomer = (order, action, payload, products, now) => {
  const p = payload || {};
  const stamp = { updatedAt: now };
  switch (action) {
    case "paid": {
      if (order.status !== "pending_payment" || held(order) !== "yes") return fail("not_payable");
      if (!["venmo", "zelle"].includes(p.paymentMethod)) return bad("paymentMethod");
      const sender = str(p.senderName);
      if (sender.length > 60) return bad("senderName");
      return done(order, "customer", "paid", { ...stamp, status: "payment_submitted", paymentMethod: p.paymentMethod, senderName: sender || null }, null, { paymentMethod: p.paymentMethod });
    }
    case "edit": {
      if (order.status !== "pending_payment") return fail("not_editable");
      if (held(order) === "unknown") return fail("needs_review");
      if (held(order) === "no" || isExpired(order, now)) return fail("not_editable");
      if (Array.isArray(p.lines) && p.lines.length > MAX_LINES) return bad("lines");
      const merged = mergeLines(Array.isArray(p.lines) ? p.lines.filter(l => l && typeof l === "object").map(l => ({ id: l.id, qty: l.qty, ...(l.variant ? { variant: l.variant } : {}) })) : []);
      if (!merged.ok) return merged;
      const lines = merged.lines;
      const t = computeTotals({ products, lines, prevLines: order.items || [], promo: order.promo || null, deliveryMethod: order.deliveryMethod ?? "delivery", zip: order.customer?.zip || "", lang: order.lang || "ko" });
      if (!t.ok) return t;
      if (!t.shipKnown) return bad("zip");
      if (typeof p.expectedTotal === "number" && differs(t.total, p.expectedTotal)) return fail("total_changed", totalsDetail(t));
      const s = planStock(products, itemLines(t.items), itemLines(order.items));
      if (!s.ok) return stockFail(s);
      return done(order, "customer", "edit", { ...stamp, items: t.items, ...totalsDetail(t) }, s, { total: t.total, prevTotal: order.total });
    }
    case "cancel": {
      if (order.status !== "pending_payment") return fail("not_cancellable");
      if (held(order) === "unknown") return fail("needs_review");
      const s = held(order) === "yes" ? giveItems(order, products) : null;
      return done(order, "customer", "cancel", { ...stamp, status: "cancelled", cancelledBy: "customer", cancelledAt: now, stockDeducted: false }, s, { stockReturned: !!s });
    }
    default: return fail("bad_action");
  }
};

// ---------- admin ----------

const FROM = {
  confirm: ["pending_payment", "payment_submitted"],
  notFound: ["payment_submitted"],
  revert: ["payment_submitted", "preparing"], // the steps back the admin page allows today
  prepare: ["confirmed"],
  ship: ["confirmed", "preparing"],
  deliver: ["confirmed", "preparing", "shipped"],
  setMethod: CHANGEABLE,
  setTracking: ["pending_payment", "payment_submitted", "confirmed", "preparing", "shipped", "delivered"],
  cancel: ACTIVE,
  revive: ["cancelled"],
  hold: ACTIVE,
  markHeld: ACTIVE, // only while stockDeducted is missing (checked below)
  markNotHeld: ACTIVE,
  reissueLink: null, // any status
};

export const planAdmin = (order, action, payload, products, now) => {
  const p = payload || {};
  if (!Object.prototype.hasOwnProperty.call(FROM, action)) return fail("bad_action");
  // A cancel says which status the owner's screen showed: if the order has moved on (the customer pressed
  // I Paid meanwhile), nothing is written. Without expectStatus it behaves as before.
  if (action === "cancel" && p.expectStatus !== undefined && p.expectStatus !== order.status) return fail("changed_since");
  if (FROM[action] && !FROM[action].includes(order.status)) return fail("bad_transition");
  const stamp = { updatedAt: now };
  const h = held(order);
  const tracking = str(p.trackingNum).slice(0, 40);
  switch (action) {
    case "confirm": {
      if (h === "unknown") return fail("needs_review");
      if (h === "yes") return done(order, "admin", "confirm", { ...stamp, status: "confirmed" }, null, { stockTaken: false });
      const s = takeItems(order, products);
      if (!s.ok) return stockFail(s);
      return done(order, "admin", "confirm", { ...stamp, status: "confirmed", stockDeducted: true, legacyReview: null }, s, { stockTaken: true });
    }
    case "notFound":
      // notFoundAt tells the not-found mail apart from one time to the next (../src/autoMailRules.js).
      return done(order, "admin", "notFound", { ...stamp, status: "pending_payment", payDeadline: now + PAY_WINDOW_MS, notFoundAt: now });
    case "revert":
      return done(order, "admin", "revert", order.status === "payment_submitted"
        ? { ...stamp, status: "pending_payment", payDeadline: now + PAY_WINDOW_MS, ...(order.notFoundAt != null ? { notFoundAt: null } : {}) }
        : { ...stamp, status: "confirmed" });
    case "prepare":
      return done(order, "admin", "prepare", { ...stamp, status: "preparing" });
    case "ship":
      return done(order, "admin", "ship", { ...stamp, status: "shipped", ...(tracking ? { trackingNum: tracking } : {}) }, null, { hasTracking: !!(tracking || order.trackingNum) });
    case "deliver":
      return done(order, "admin", "deliver", { ...stamp, status: "delivered" });
    case "setMethod": {
      const to = p.method;
      if (!methodsFor(order).includes(to)) return bad("method");
      const from = fulfillMethodOf(order);
      if (to === from) return fail("same_method");
      const missing = missingFor(order, to);
      if (missing.length) return fail("no_address", { missing });
      // Not through done(): money, status and stock stay, and so does updatedAt, which the admin screens read as
      // "when I Paid was pressed / the payment was confirmed". methodChangedAt tells one change mail from the next.
      return {
        ok: true,
        patch: { fulfillMethod: to, methodChangedAt: now },
        writes: {},
        events: [eventOf(now, "admin", "setMethod", order.status, order.status, { from, to })],
        stockLog: [],
      };
    }
    case "setTracking":
      return done(order, "admin", "setTracking", { ...stamp, trackingNum: tracking }, null, { hasTracking: !!tracking });
    case "cancel": {
      if (h === "unknown") return fail("needs_review");
      const s = h === "yes" ? giveItems(order, products) : null;
      return done(order, "admin", "cancel", { ...stamp, status: "cancelled", cancelledBy: "admin", cancelledAt: now, stockDeducted: false }, s, { stockReturned: !!s });
    }
    case "revive": {
      // A cancelled order still marked as holding stock is not trusted: the old cancel may have given it back already.
      if (h !== "no") return fail("needs_review");
      const s = takeItems(order, products);
      if (!s.ok) return stockFail(s);
      return done(order, "admin", "revive", { ...stamp, status: "confirmed", stockDeducted: true, cancelledBy: null, cancelledAt: null }, s, { stockTaken: true });
    }
    case "hold": {
      if (h === "unknown") return fail("needs_review");
      if (h === "yes") return fail("bad_transition");
      const s = takeItems(order, products);
      if (!s.ok) return stockFail(s);
      const patch = { ...stamp, stockDeducted: true, legacyReview: null, ...(order.status === "pending_payment" ? { payDeadline: now + PAY_WINDOW_MS } : {}) };
      return done(order, "admin", "hold", patch, s, { stockTaken: true });
    }
    case "markHeld":
      if (h !== "unknown") return fail("bad_transition");
      return done(order, "admin", "markHeld", { ...stamp, stockDeducted: true, legacyReview: null });
    case "markNotHeld":
      if (h !== "unknown") return fail("bad_transition");
      return done(order, "admin", "markNotHeld", { ...stamp, stockDeducted: false, legacyReview: legacyReviewOf({ ...order, stockDeducted: false }) });
    case "reissueLink": {
      if (typeof p.token !== "string" || p.token.length < 32) return bad("token");
      return done(order, "admin", "reissueLink", { ...stamp, token: p.token, linkReissuedAt: now });
    }
  }
  return fail("bad_action");
};

// ---------- customer view ----------

// The only order data a customer response may carry: no street address, ZIP, gate code, full phone, email,
// Instagram ID, sender name, token, or the derived payment/fulfillment fields. Of the mail records it says one thing:
// emailed, whether the order mail with the current link really went out. Of a refund: amount, method and time of
// the records that stand, never the reason or the typed note.
export const publicView = (order, now) => {
  const expired = isExpired(order, now);
  const canPay = order.status === "pending_payment" && held(order) === "yes";
  const showPayInfo = canPay && !expired;
  const c = order.customer || {};
  const digits = String(order.phone || "").replace(/\D/g, "");
  return {
    orderNum: order.orderNum ?? null,
    code: order.code ?? null,
    status: order.status,
    expired,
    lang: order.lang || "ko",
    items: (order.items || []).map(it => ({ id: it.id, name: it.name, price: it.price, qty: it.qty, ...(it.variant ? { variant: it.variant } : {}) })),
    subtotal: order.subtotal ?? null,
    discount: order.discount ?? 0,
    shipping: order.shipping ?? 0,
    shipRate: (order.deliveryMethod ?? "delivery") === "delivery" ? getShipCost(c.zip) : 0,
    total: order.total ?? null,
    promo: order.promo ? promoSnapshot(order.promo) : null,
    deliveryMethod: order.deliveryMethod ?? null, // what was ordered: item edits price with it
    fulfillMethod: fulfillMethodOf(order), // how it is handed over: what the page tells the customer
    city: c.city || "",
    state: c.state || "",
    phoneLast4: digits.slice(-4),
    firstName: String(c.name || "").trim().split(/\s+/)[0] || "",
    payDeadline: toMs(order.payDeadline),
    createdAt: toMs(order.createdAt),
    // A number typed before the owner switched the order to a hand-over tracks nothing.
    trackingNum: order.fulfillMethod && fulfillMethodOf(order) !== "delivery" ? "" : order.trackingNum || "",
    paymentMethod: order.paymentMethod ?? null,
    showPayInfo,
    canPay,
    canEdit: showPayInfo,
    canCancel: order.status === "pending_payment" && held(order) !== "unknown",
    emailed: autoMailState(order, "order", now) === "sent",
    refunds: activeRefunds(order).map(r => ({ amount: r.amount, method: r.method, at: r.at })),
  };
};
