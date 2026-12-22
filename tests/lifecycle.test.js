import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PAY_WINDOW_MS, MAX_OPEN_UNPAID, cleanInput, planCreate, isExpired, planCustomer, planAdmin, publicView,
  splitStatus, legacyReviewOf, phoneDigitsOf, promoUsable,
} from "../server/lifecycle.js";

const now = 1_800_000_000_000;
const DAY = 86400000;
const STATUSES = ["pending_payment", "payment_submitted", "confirmed", "preparing", "shipped", "delivered", "cancelled"];
const TOKEN = "tok_" + "x".repeat(39);
const products = () => ({
  noodle: { nameKo: "아이국수", nameEn: "Kids Noodle", price: 9, minQty: 2, mixMatch: true,
    tiered: [{ qty: 3, price: 8 }, { qty: 5, price: 7.6 }, { qty: 6, price: 7.5 }],
    variants: [{ label: "A", price: 9, stock: 5 }, { label: "B", price: 9, stock: 5 }] },
  puff: { nameKo: "퍼프", nameEn: "Puff", price: 20, stock: 10, variants: [] },
});
const raw = over => ({
  name: " test buyer ", phone: "(714) 555-0100", email: " Buyer@Example.TEST ", igHandle: "@buyer_ig",
  deliveryMethod: "delivery", address: "1 test st", city: "irvine", state: "ca", zip: "92618", gateCode: "gate-4321",
  lang: "ko", promoCode: "", requestId: "req-0123456789abcdef", expectedTotal: 49, lines: [{ id: "puff", qty: 2 }],
  ...over,
});
const input = over => { const r = cleanInput(raw(over)); assert.equal(r.ok, true, JSON.stringify(r)); return r.input; };
const create = (over = {}, opts = {}) =>
  planCreate({ input: input(over), products: products(), promo: null, code: "N-48273", token: TOKEN, now, openUnpaid: 0, ...opts });
const base = create().order; // puff×2, delivery 92618: subtotal 40, shipping 9, total 49, stockDeducted true
const order = over => ({ ...base, ...over });
const noStockFlag = over => { const o = order(over); delete o.stockDeducted; return o; };

// Apply stockLog rows to products and compare with the planner's writes: every written field must match,
// and no product may change without a write.
const assertLogMatchesWrites = (prods, r) => {
  const after = JSON.parse(JSON.stringify(prods));
  for (const row of r.stockLog) {
    const p = after[row.productId];
    if (row.variant) { const v = p.variants.find(x => x.label === row.variant); v.stock = (v.stock || 0) + row.delta; }
    else p.stock = (p.stock || 0) + row.delta;
  }
  for (const id of Object.keys(prods)) {
    const w = r.writes[id] || {};
    if ("stock" in w) assert.equal(after[id].stock, w.stock, `${id}.stock`);
    else assert.equal(after[id].stock, prods[id].stock, `${id}.stock unchanged`);
    if ("variants" in w) assert.deepEqual(after[id].variants, w.variants, `${id}.variants`);
    else assert.deepEqual(after[id].variants, prods[id].variants, `${id}.variants unchanged`);
  }
};

// ---------- cleanInput ----------

test("cleanInput normalizes a complete delivery input", () => {
  const i = input();
  assert.equal(i.name, "TEST BUYER");
  assert.equal(i.email, "buyer@example.test");
  assert.equal(i.igHandle, "buyer_ig");
  assert.equal(i.phone, "(714) 555-0100");
  assert.equal(i.address, "1 TEST ST"); assert.equal(i.city, "IRVINE"); assert.equal(i.state, "CA");
  assert.equal(i.zip, "92618"); assert.equal(i.gateCode, "");
  assert.deepEqual(i.lines, [{ id: "puff", qty: 2 }]);
});

test("cleanInput names the bad field", () => {
  const field = over => { const r = cleanInput(raw(over)); assert.equal(r.ok, false); assert.equal(r.code, "bad_input"); return r.detail.field; };
  assert.equal(field({ name: "  " }), "name");
  assert.equal(field({ name: "x".repeat(61) }), "name");
  assert.equal(field({ phone: "714555010" }), "phone");
  assert.equal(field({ email: "a@b" }), "email");
  assert.equal(field({ email: "" }), "email");
  assert.equal(field({ deliveryMethod: "cash" }), "deliveryMethod");
  assert.equal(field({ zip: "9261" }), "zip");
  assert.equal(field({ address: "" }), "address");
  assert.equal(field({ deliveryMethod: "irvine", gateCode: "" }), "gateCode");
  assert.equal(field({ requestId: "x" }), "requestId");
  assert.equal(field({ expectedTotal: NaN }), "expectedTotal");
  assert.equal(field({ lines: "puff" }), "lines");
});

test("cleanInput keeps only what each delivery method uses", () => {
  const bp = input({ deliveryMethod: "buena_park", address: "1 test st", zip: "", gateCode: "x" });
  assert.equal(bp.address, ""); assert.equal(bp.city, ""); assert.equal(bp.state, ""); assert.equal(bp.zip, ""); assert.equal(bp.gateCode, "");
  const irv = input({ deliveryMethod: "irvine", zip: "92618" });
  assert.equal(irv.zip, ""); assert.equal(irv.gateCode, "gate-4321");
});

// ---------- planCreate ----------

test("planCreate holds stock and builds the order", () => {
  const r = create();
  assert.equal(r.ok, true);
  const o = r.order;
  assert.equal(o.status, "pending_payment");
  assert.equal(o.stockDeducted, true);
  assert.equal(o.payDeadline, now + PAY_WINDOW_MS);
  assert.equal(o.orderNum, "N-48273"); assert.equal(o.code, "N-48273"); assert.equal(o.token, TOKEN);
  assert.equal(o.total, 49); assert.equal(o.shipping, 9);
  assert.equal(o.paymentStatus, "unpaid"); assert.equal(o.fulfillmentStatus, "none");
  assert.equal(o.createdAt, now); assert.equal(o.updatedAt, now);
  assert.equal(o.promo, null);
  assert.deepEqual(o.customer, { name: "TEST BUYER", address: "1 TEST ST", city: "IRVINE", state: "CA", zip: "92618", gateCode: "" });
  assert.deepEqual(r.writes, { puff: { stock: 8 } });
  assert.equal(PAY_WINDOW_MS, DAY); assert.equal(MAX_OPEN_UNPAID, 2);
});

test("planCreate refusals", () => {
  assert.equal(create({}, { openUnpaid: 2 }).code, "too_many_open");
  assert.equal(create({ promoCode: "nope" }).code, "bad_promo");
  const promo = { code: "TEN", type: "percent", value: 10, minOrder: 0, active: true };
  assert.equal(create({ promoCode: "ten" }, { promo: { ...promo, active: false } }).code, "bad_promo");
  assert.equal(create({ promoCode: "ten" }, { promo: { ...promo, expiresAt: now - 1 } }).code, "bad_promo");
  const off = create({ expectedTotal: 49.01 });
  assert.deepEqual(off, { ok: false, code: "total_changed", detail: { subtotal: 40, discount: 0, shipping: 9, total: 49 } });
  const short = create({ lines: [{ id: "puff", qty: 11 }], expectedTotal: 220 });
  assert.equal(short.ok, false); assert.equal(short.code, "out_of_stock");
  assert.deepEqual(short.detail.issues, [{ id: "puff", variant: null, name: "퍼프", available: 10, wanted: 11 }]);
  assert.equal(short.writes, undefined);
});

test("planCreate keeps a coupon snapshot with its code", () => {
  const promo = { code: "TEN", type: "percent", value: 10, minOrder: 50, active: true, expiresAt: now + DAY };
  const r = create({ promoCode: "ten", lines: [{ id: "puff", qty: 5 }], expectedTotal: 99 }, { promo });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.order.promo, { code: "TEN", type: "percent", value: 10, minOrder: 50 });
  assert.equal(r.order.discount, 10); assert.equal(r.order.total, 99);
  assert.equal(create({ promoCode: "ten", lines: [{ id: "puff", qty: 2 }], expectedTotal: 45 }, { promo }).code, "promo_min_order");
});

// ---------- isExpired ----------

test("isExpired", () => {
  assert.equal(isExpired(order({ payDeadline: now }), now), false);
  assert.equal(isExpired(order({ payDeadline: now }), now + 1), true);
  for (const s of STATUSES.slice(1)) assert.equal(isExpired(order({ status: s, payDeadline: now }), now + 1), false);
  assert.equal(isExpired(order({ payDeadline: undefined }), now), false);
});

// ---------- planCustomer ----------

test("customer paid", () => {
  const r = planCustomer(order({ payDeadline: now - 1 }), "paid", { paymentMethod: "zelle", senderName: "  Test Sender " }, products(), now);
  assert.equal(r.ok, true);
  assert.equal(r.patch.status, "payment_submitted"); assert.equal(r.patch.paymentMethod, "zelle"); assert.equal(r.patch.senderName, "Test Sender");
  assert.equal(r.patch.paymentStatus, "submitted"); assert.equal(r.patch.fulfillmentStatus, "none");
  assert.deepEqual(r.writes, {}); assert.deepEqual(r.stockLog, []);
  assert.equal(planCustomer(order(), "paid", { paymentMethod: "venmo" }, products(), now).patch.senderName, null);
  for (const s of ["confirmed", "cancelled"]) assert.equal(planCustomer(order({ status: s }), "paid", { paymentMethod: "venmo" }, products(), now).code, "not_payable");
  assert.equal(planCustomer(order(), "paid", { paymentMethod: "cash" }, products(), now).code, "bad_input");
});

test("customer edit", () => {
  const lines = [{ id: "puff", qty: 3 }];
  assert.equal(planCustomer(order({ payDeadline: now - 1 }), "edit", { lines }, products(), now).code, "not_editable");
  assert.equal(planCustomer(order({ status: "payment_submitted" }), "edit", { lines }, products(), now).code, "not_editable");
  const r = planCustomer(order(), "edit", { lines, expectedTotal: 69 }, products(), now);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.patch.payDeadline, undefined, "deadline is not changed");
  assert.equal(r.patch.total, 69);
  assert.deepEqual(r.writes, { puff: { stock: 9 } }); // the held 2 go back, 3 are taken
  assert.equal(planCustomer(order(), "edit", { lines, expectedTotal: 69.01 }, products(), now).code, "total_changed");
  assert.equal(planCustomer(order(), "edit", { lines: [{ id: "puff", qty: 20 }] }, products(), now).code, "out_of_stock");
});

test("pickup and irvine edit never add shipping", () => {
  for (const m of ["buena_park", "irvine"]) {
    const o = create({ deliveryMethod: m, zip: "", expectedTotal: 40 }).order;
    assert.equal(o.shipping, 0);
    const r = planCustomer(o, "edit", { lines: [{ id: "puff", qty: 1 }] }, products(), now);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.patch.shipping, 0); assert.equal(r.patch.total, 20);
  }
  // a delivery order whose ZIP is missing is refused rather than shipped for free
  const noZip = order({ customer: { ...base.customer, zip: "" } });
  assert.deepEqual(planCustomer(noZip, "edit", { lines: [{ id: "puff", qty: 1 }] }, products(), now), { ok: false, code: "bad_input", detail: { field: "zip" } });
});

test("adding an item keeps the coupon discount", () => {
  const promo = { code: "TEN", type: "percent", value: 10, minOrder: 0, active: true };
  const o = create({ promoCode: "TEN", lines: [{ id: "puff", qty: 5 }], expectedTotal: 99 }, { promo }).order;
  const r = planCustomer(o, "edit", { lines: [{ id: "puff", qty: 5 }, { id: "noodle", variant: "A", qty: 2 }] }, products(), now);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.patch.subtotal, 118); assert.equal(r.patch.discount, 11.8); assert.equal(r.patch.shipping, 9); assert.equal(r.patch.total, 115.2);
  assert.deepEqual(r.patch.items[1], { id: "noodle", name: "아이국수 (A)", price: 9, qty: 2, variant: "A" });
});

test("cancel gives back stock only when stockDeducted is true; second cancel fails with not_cancellable", () => {
  for (const plan of [planCustomer, planAdmin]) {
    const r = plan(order(), "cancel", {}, products(), now);
    assert.equal(r.ok, true);
    assert.deepEqual(r.writes, { puff: { stock: 12 } });
    assert.equal(r.patch.status, "cancelled"); assert.equal(r.patch.stockDeducted, false); assert.equal(r.patch.cancelledAt, now);
    assert.equal(r.patch.cancelledBy, plan === planCustomer ? "customer" : "admin");
    const again = plan({ ...order(), ...r.patch }, "cancel", {}, products(), now);
    assert.equal(again.ok, false);
    assert.equal(again.code, plan === planCustomer ? "not_cancellable" : "bad_transition");
    const notHeld = plan(order({ stockDeducted: false }), "cancel", {}, products(), now);
    assert.equal(notHeld.ok, true); assert.deepEqual(notHeld.writes, {}); assert.deepEqual(notHeld.stockLog, []);
  }
  assert.equal(planCustomer(order({ status: "payment_submitted" }), "cancel", {}, products(), now).code, "not_cancellable");
});

test("cancel keeps the flavor and gives it back", () => {
  const o = create({ lines: [{ id: "noodle", variant: "A", qty: 2 }, { id: "noodle", variant: "B", qty: 1 }], expectedTotal: 33 }).order;
  const r = planCustomer(o, "cancel", {}, products(), now);
  assert.deepEqual(r.writes.noodle.variants.map(v => v.stock), [7, 6]);
  assert.deepEqual(r.stockLog.map(s => [s.variant, s.delta]), [["A", 2], ["B", 1]]);
});

// ---------- planAdmin ----------

const ADMIN_TABLE = {
  confirm: ["pending_payment", "payment_submitted"],
  notFound: ["payment_submitted"],
  revert: ["payment_submitted", "preparing"],
  prepare: ["confirmed"],
  ship: ["confirmed", "preparing"],
  deliver: ["confirmed", "preparing", "shipped"],
  setTracking: ["pending_payment", "payment_submitted", "confirmed", "preparing", "shipped", "delivered"],
  cancel: ["pending_payment", "payment_submitted", "confirmed", "preparing"],
  revive: ["cancelled"],
  hold: ["pending_payment", "payment_submitted", "confirmed", "preparing"],
  reissueLink: STATUSES,
};
const PAYLOAD = { ship: { trackingNum: " 1Z999 " }, setTracking: { trackingNum: "1Z999" }, reissueLink: { token: "tok_" + "y".repeat(39) } };
const flagFor = action => (action === "revive" || action === "hold" ? false : true);

test("admin moves follow the table", () => {
  for (const [action, allowed] of Object.entries(ADMIN_TABLE)) {
    for (const s of STATUSES) {
      const r = planAdmin(order({ status: s, stockDeducted: flagFor(action) }), action, PAYLOAD[action] || {}, products(), now);
      if (allowed.includes(s)) assert.equal(r.ok, true, `${action} from ${s}: ${JSON.stringify(r)}`);
      else assert.deepEqual(r, { ok: false, code: "bad_transition" }, `${action} from ${s}`);
    }
  }
  assert.deepEqual(planAdmin(order(), "explode", {}, products(), now), { ok: false, code: "bad_action" });
});

test("admin move results", () => {
  const go = (s, action, extra = {}) => planAdmin(order({ status: s, ...extra }), action, PAYLOAD[action] || {}, products(), now);
  assert.equal(go("payment_submitted", "notFound").patch.payDeadline, now + DAY);
  assert.equal(go("payment_submitted", "notFound").patch.status, "pending_payment");
  assert.equal(go("payment_submitted", "revert").patch.payDeadline, now + DAY);
  assert.equal(go("preparing", "revert").patch.status, "confirmed");
  assert.equal(go("confirmed", "prepare").patch.status, "preparing");
  assert.equal(go("confirmed", "ship").patch.trackingNum, "1Z999");
  assert.equal(go("preparing", "ship", { trackingNum: "OLD" }).patch.trackingNum, "1Z999");
  assert.equal(planAdmin(order({ status: "confirmed" }), "ship", {}, products(), now).patch.trackingNum, undefined);
  assert.equal(go("shipped", "deliver").patch.status, "delivered");
  assert.equal(go("delivered", "setTracking").patch.status, undefined);
  assert.equal(go("delivered", "setTracking").patch.trackingNum, "1Z999");
  assert.equal(go("confirmed", "reissueLink").patch.token, PAYLOAD.reissueLink.token);
  assert.equal(planAdmin(order(), "reissueLink", {}, products(), now).code, "bad_input");
  for (const [s, a] of [["payment_submitted", "notFound"], ["confirmed", "prepare"], ["delivered", "setTracking"]]) {
    assert.equal(go(s, a).patch.updatedAt, now);
  }
});

test("notFound then cancel gives the stock back", () => {
  const nf = planAdmin(order({ status: "payment_submitted" }), "notFound", {}, products(), now);
  const r = planAdmin({ ...order({ status: "payment_submitted" }), ...nf.patch }, "cancel", {}, products(), now);
  assert.deepEqual(r.writes, { puff: { stock: 12 } });
});

test("confirm takes stock only when stockDeducted is explicitly false", () => {
  const taken = planAdmin(order({ stockDeducted: false, legacyReview: "unpaid" }), "confirm", {}, products(), now);
  assert.equal(taken.ok, true);
  assert.deepEqual(taken.writes, { puff: { stock: 8 } });
  assert.equal(taken.patch.stockDeducted, true); assert.equal(taken.patch.status, "confirmed"); assert.equal(taken.patch.legacyReview, null);
  const held = planAdmin(order({ status: "payment_submitted" }), "confirm", {}, products(), now);
  assert.equal(held.ok, true); assert.deepEqual(held.writes, {}); assert.deepEqual(held.stockLog, []);
  assert.equal(held.patch.stockDeducted, undefined);
});

test("confirm with stock short fails with out_of_stock and writes nothing", () => {
  const prods = products(); prods.puff.stock = 1;
  const r = planAdmin(order({ stockDeducted: false }), "confirm", {}, prods, now);
  assert.equal(r.ok, false); assert.equal(r.code, "out_of_stock");
  assert.deepEqual(r.detail.issues, [{ id: "puff", variant: null, name: "퍼프", available: 1, wanted: 2 }]);
  assert.equal(r.writes, undefined); assert.equal(r.patch, undefined);
});

test("stockDeducted undefined: confirm, cancel, revive, hold, customer edit and customer cancel fail with needs_review and write nothing", () => {
  const cases = [
    [planAdmin, "confirm", "pending_payment"], [planAdmin, "confirm", "payment_submitted"],
    [planAdmin, "cancel", "pending_payment"], [planAdmin, "cancel", "confirmed"],
    [planAdmin, "revive", "cancelled"], [planAdmin, "hold", "pending_payment"], [planAdmin, "hold", "confirmed"],
    [planCustomer, "edit", "pending_payment"], [planCustomer, "cancel", "pending_payment"],
  ];
  for (const [plan, action, status] of cases) {
    const r = plan(noStockFlag({ status }), action, { lines: [{ id: "puff", qty: 3 }] }, products(), now);
    assert.deepEqual(r, { ok: false, code: "needs_review" }, `${action} from ${status}`);
  }
  // null is treated the same as a missing field
  assert.equal(planAdmin(order({ stockDeducted: null }), "confirm", {}, products(), now).code, "needs_review");
});

test("stockDeducted undefined: prepare, ship, deliver, setTracking, revert, reissueLink succeed", () => {
  const cases = [["prepare", "confirmed"], ["ship", "preparing"], ["deliver", "shipped"], ["setTracking", "confirmed"],
    ["revert", "payment_submitted"], ["revert", "preparing"], ["reissueLink", "pending_payment"], ["notFound", "payment_submitted"]];
  for (const [action, status] of cases) {
    const r = planAdmin(noStockFlag({ status }), action, PAYLOAD[action] || {}, products(), now);
    assert.equal(r.ok, true, `${action} from ${status}: ${JSON.stringify(r)}`);
    assert.deepEqual(r.writes, {}); assert.deepEqual(r.stockLog, []);
    assert.equal("stockDeducted" in r.patch, false);
  }
});

test("markHeld and markNotHeld only from undefined; hold only when false; paid only when true", () => {
  const mh = planAdmin(noStockFlag({ status: "confirmed", legacyReview: "unknown" }), "markHeld", {}, products(), now);
  assert.equal(mh.ok, true); assert.deepEqual(mh.writes, {}); assert.deepEqual(mh.stockLog, []);
  assert.equal(mh.patch.stockDeducted, true); assert.equal(mh.patch.legacyReview, null);
  const mn = planAdmin(noStockFlag({ status: "confirmed", legacyReview: "unknown" }), "markNotHeld", {}, products(), now);
  assert.equal(mn.ok, true); assert.deepEqual(mn.writes, {});
  assert.equal(mn.patch.stockDeducted, false); assert.equal(mn.patch.legacyReview, "owed");
  for (const flag of [true, false]) for (const a of ["markHeld", "markNotHeld"]) {
    assert.deepEqual(planAdmin(order({ stockDeducted: flag }), a, {}, products(), now), { ok: false, code: "bad_transition" });
  }
  const h = planAdmin(order({ stockDeducted: false, legacyReview: "unpaid", payDeadline: now - 5 * DAY }), "hold", {}, products(), now);
  assert.equal(h.ok, true);
  assert.deepEqual(h.writes, { puff: { stock: 8 } });
  assert.equal(h.patch.stockDeducted, true); assert.equal(h.patch.legacyReview, null); assert.equal(h.patch.payDeadline, now + DAY);
  assert.equal(planAdmin(order({ status: "confirmed", stockDeducted: false }), "hold", {}, products(), now).patch.payDeadline, undefined);
  assert.deepEqual(planAdmin(order({ stockDeducted: true }), "hold", {}, products(), now), { ok: false, code: "bad_transition" });
  const prods = products(); prods.puff.stock = 0;
  assert.equal(planAdmin(order({ stockDeducted: false }), "hold", {}, prods, now).code, "out_of_stock");
  assert.equal(planCustomer(order({ stockDeducted: false }), "paid", { paymentMethod: "venmo" }, products(), now).code, "not_payable");
  assert.equal(planCustomer(noStockFlag({}), "paid", { paymentMethod: "venmo" }, products(), now).code, "not_payable");
  assert.equal(planCustomer(order(), "paid", { paymentMethod: "venmo" }, products(), now).ok, true);
});

test("revive takes the items again, or fails with out_of_stock", () => {
  const cancelled = order({ status: "cancelled", stockDeducted: false, cancelledBy: "admin", cancelledAt: now - 1 });
  const r = planAdmin(cancelled, "revive", {}, products(), now);
  assert.equal(r.patch.status, "confirmed"); assert.equal(r.patch.stockDeducted, true);
  assert.equal(r.patch.cancelledBy, null); assert.equal(r.patch.cancelledAt, null);
  assert.deepEqual(r.writes, { puff: { stock: 8 } });
  const prods = products(); prods.puff.stock = 1;
  assert.equal(planAdmin(cancelled, "revive", {}, prods, now).code, "out_of_stock");
  // a cancelled order still flagged as holding stock is not trusted
  assert.equal(planAdmin(order({ status: "cancelled", stockDeducted: true }), "revive", {}, products(), now).code, "needs_review");
});

// ---------- events and stock log ----------

const successfulPlans = () => {
  const o = order();
  const promo = { code: "TEN", type: "percent", value: 10, minOrder: 0, active: true };
  return [
    ["create", "customer", null, "pending_payment", create()],
    ["create", "customer", null, "pending_payment", create({ promoCode: "TEN", lines: [{ id: "puff", qty: 5 }, { id: "noodle", variant: "A", qty: 2 }, { id: "noodle", variant: "B", qty: 1 }], expectedTotal: 120.6 }, { promo })],
    ["paid", "customer", "pending_payment", "payment_submitted", planCustomer(o, "paid", { paymentMethod: "venmo", senderName: "Test Sender" }, products(), now)],
    ["edit", "customer", "pending_payment", "pending_payment", planCustomer(o, "edit", { lines: [{ id: "puff", qty: 1 }, { id: "noodle", variant: "B", qty: 2 }] }, products(), now)],
    ["cancel", "customer", "pending_payment", "cancelled", planCustomer(o, "cancel", {}, products(), now)],
    ["confirm", "admin", "pending_payment", "confirmed", planAdmin(order({ stockDeducted: false }), "confirm", {}, products(), now)],
    ["confirm", "admin", "payment_submitted", "confirmed", planAdmin(order({ status: "payment_submitted" }), "confirm", {}, products(), now)],
    ["notFound", "admin", "payment_submitted", "pending_payment", planAdmin(order({ status: "payment_submitted" }), "notFound", {}, products(), now)],
    ["revert", "admin", "preparing", "confirmed", planAdmin(order({ status: "preparing" }), "revert", {}, products(), now)],
    ["prepare", "admin", "confirmed", "preparing", planAdmin(order({ status: "confirmed" }), "prepare", {}, products(), now)],
    ["ship", "admin", "preparing", "shipped", planAdmin(order({ status: "preparing" }), "ship", { trackingNum: "1Z999" }, products(), now)],
    ["deliver", "admin", "shipped", "delivered", planAdmin(order({ status: "shipped" }), "deliver", {}, products(), now)],
    ["setTracking", "admin", "shipped", "shipped", planAdmin(order({ status: "shipped" }), "setTracking", { trackingNum: "1Z999" }, products(), now)],
    ["cancel", "admin", "confirmed", "cancelled", planAdmin(order({ status: "confirmed" }), "cancel", {}, products(), now)],
    ["revive", "admin", "cancelled", "confirmed", planAdmin(order({ status: "cancelled", stockDeducted: false }), "revive", {}, products(), now)],
    ["hold", "admin", "pending_payment", "pending_payment", planAdmin(order({ stockDeducted: false }), "hold", {}, products(), now)],
    ["markHeld", "admin", "confirmed", "confirmed", planAdmin(noStockFlag({ status: "confirmed" }), "markHeld", {}, products(), now)],
    ["markNotHeld", "admin", "pending_payment", "pending_payment", planAdmin(noStockFlag({}), "markNotHeld", {}, products(), now)],
    ["reissueLink", "admin", "pending_payment", "pending_payment", planAdmin(o, "reissueLink", { token: "tok_" + "z".repeat(39) }, products(), now)],
  ];
};

test("every successful plan carries an event, and stockLog rows equal the stock changes (sum of deltas matches writes)", () => {
  for (const [type, actor, from, to, r] of successfulPlans()) {
    assert.equal(r.ok, true, `${type}: ${JSON.stringify(r)}`);
    assert.equal(r.events.length, 1, type);
    const e = r.events[0];
    assert.deepEqual({ at: e.at, actor: e.actor, type: e.type, from: e.from, to: e.to }, { at: now, actor, type, from, to }, type);
    assert.equal(typeof e.detail, "object");
    for (const row of r.stockLog) {
      assert.deepEqual(Object.keys(row).sort(), ["actor", "at", "delta", "productId", "reason", "variant"], type);
      assert.equal(row.at, now); assert.equal(row.reason, type); assert.equal(row.actor, actor);
      assert.notEqual(row.delta, 0);
    }
    assertLogMatchesWrites(products(), r);
    const rec = r.order || r.patch;
    const status = rec.status || base.status;
    assert.ok(rec.paymentStatus, `${type} paymentStatus`); assert.ok(rec.fulfillmentStatus, `${type} fulfillmentStatus`);
    if (rec.status) assert.equal(rec.fulfillmentStatus, splitStatus(status, "unpaid").fulfillmentStatus);
  }
});

test("events never contain name, phone, email, address, zip, gate code or token", () => {
  const secrets = ["TEST BUYER", "test buyer", "714", "555-0100", "5550100", "buyer@example.test", "Buyer@Example", "1 TEST ST", "92618", "gate-4321", TOKEN, "tok_", "Test Sender", "buyer_ig", "1Z999"];
  const irv = create({ deliveryMethod: "irvine", zip: "", expectedTotal: 40 });
  const all = [...successfulPlans().map(x => x[4]), irv];
  for (const r of all) {
    const s = JSON.stringify(r.events) + JSON.stringify(r.stockLog);
    for (const secret of secrets) assert.equal(s.includes(secret), false, `${r.events[0].type} leaks ${secret}: ${s}`);
  }
});

// ---------- splitStatus and legacyReviewOf ----------

test("splitStatus table", () => {
  const t = (s, prev) => splitStatus(s, prev);
  assert.deepEqual(t("pending_payment"), { paymentStatus: "unpaid", fulfillmentStatus: "none" });
  assert.deepEqual(t("payment_submitted"), { paymentStatus: "submitted", fulfillmentStatus: "none" });
  assert.deepEqual(t("confirmed"), { paymentStatus: "confirmed", fulfillmentStatus: "none" });
  assert.deepEqual(t("preparing"), { paymentStatus: "confirmed", fulfillmentStatus: "preparing" });
  assert.deepEqual(t("shipped"), { paymentStatus: "confirmed", fulfillmentStatus: "shipped" });
  assert.deepEqual(t("delivered"), { paymentStatus: "confirmed", fulfillmentStatus: "delivered" });
  assert.deepEqual(t("cancelled", "confirmed"), { paymentStatus: "refund_needed", fulfillmentStatus: "cancelled" });
  assert.deepEqual(t("cancelled", "submitted"), { paymentStatus: "submitted", fulfillmentStatus: "cancelled" });
  assert.deepEqual(t("cancelled"), { paymentStatus: "unpaid", fulfillmentStatus: "cancelled" });
});

test("cancelling a confirmed order marks a refund as needed, also for an order without paymentStatus", () => {
  assert.equal(planAdmin(order({ status: "confirmed", paymentStatus: "confirmed" }), "cancel", {}, products(), now).patch.paymentStatus, "refund_needed");
  const legacy = order({ status: "preparing" }); delete legacy.paymentStatus;
  assert.equal(planAdmin(legacy, "cancel", {}, products(), now).patch.paymentStatus, "refund_needed");
  assert.equal(planAdmin(order(), "cancel", {}, products(), now).patch.paymentStatus, "unpaid");
  assert.equal(planAdmin(order({ status: "payment_submitted", paymentStatus: "submitted" }), "cancel", {}, products(), now).patch.paymentStatus, "submitted");
});

test("legacyReviewOf follows only the stockDeducted field", () => {
  const lr = (status, flag) => { const o = { status }; if (flag !== undefined) o.stockDeducted = flag; return legacyReviewOf(o); };
  assert.equal(lr("pending_payment", false), "unpaid");
  for (const s of ["payment_submitted", "confirmed", "preparing"]) assert.equal(lr(s, false), "owed");
  for (const s of ["pending_payment", "payment_submitted", "confirmed", "preparing"]) assert.equal(lr(s, undefined), "unknown");
  for (const s of ["shipped", "delivered", "cancelled"]) for (const f of [undefined, false, true]) assert.equal(lr(s, f), null);
  for (const s of STATUSES) assert.equal(lr(s, true), null);
});

// ---------- publicView ----------

const VIEW_KEYS = ["orderNum", "code", "status", "expired", "lang", "items", "subtotal", "discount", "shipping", "shipRate", "total", "promo",
  "deliveryMethod", "city", "state", "phoneLast4", "firstName", "payDeadline", "createdAt", "trackingNum", "paymentMethod",
  "showPayInfo", "canPay", "canEdit", "canCancel", "emailed", "fulfillMethod", "refunds"];

test("publicView exposes exactly the listed keys and none of address, zip, gateCode, full phone, email, token", () => {
  const o = create({ deliveryMethod: "irvine", zip: "", expectedTotal: 40 }).order;
  for (const src of [base, o, { ...base, igHandle: "buyer_ig", senderName: "Test Sender" }]) {
    const v = publicView(src, now);
    assert.deepEqual(Object.keys(v).sort(), [...VIEW_KEYS].sort());
    assert.equal("paymentStatus" in v, false); assert.equal("fulfillmentStatus" in v, false);
    const s = JSON.stringify(v);
    for (const secret of ["1 TEST ST", "92618", "gate-4321", "(714) 555-0100", "7145550100", "buyer@example.test", TOKEN, "buyer_ig", "Test Sender"]) {
      assert.equal(s.includes(secret), false, `view leaks ${secret}`);
    }
  }
  const v = publicView(base, now);
  assert.equal(v.firstName, "TEST"); assert.equal(v.phoneLast4, "0100"); assert.equal(v.city, "IRVINE");
  assert.equal(v.shipRate, 9); assert.equal(publicView(o, now).shipRate, 0);
  assert.deepEqual(v.items, [{ id: "puff", name: "퍼프", price: 20, qty: 2 }]);
});

test("publicView flags", () => {
  const live = publicView(order(), now);
  assert.deepEqual([live.expired, live.showPayInfo, live.canPay, live.canEdit, live.canCancel], [false, true, true, true, true]);
  const late = publicView(order({ payDeadline: now - 1 }), now);
  assert.deepEqual([late.expired, late.showPayInfo, late.canPay, late.canEdit, late.canCancel], [true, false, true, false, true]);
  const gone = publicView(order({ status: "cancelled", stockDeducted: false }), now);
  assert.deepEqual([gone.expired, gone.showPayInfo, gone.canPay, gone.canEdit, gone.canCancel], [false, false, false, false, false]);
  const legacy = publicView(noStockFlag({}), now);
  assert.deepEqual([legacy.canPay, legacy.canEdit, legacy.canCancel], [false, false, false]);
  const legacyCode = publicView({ ...noStockFlag({}), code: undefined, orderNum: "NM-ABC-1234" }, now);
  assert.equal(legacyCode.code, null); assert.equal(legacyCode.orderNum, "NM-ABC-1234");
});

// ---------- legacyReview follows the status ----------

test("a move that changes the status refreshes legacyReview", () => {
  const owed = s => order({ status: s, stockDeducted: false, legacyReview: "owed" });
  assert.equal(planAdmin(owed("confirmed"), "cancel", {}, products(), now).patch.legacyReview, null);
  assert.equal(planAdmin(owed("payment_submitted"), "revert", {}, products(), now).patch.legacyReview, "unpaid");
  assert.equal(planAdmin(owed("payment_submitted"), "notFound", {}, products(), now).patch.legacyReview, "unpaid");
  assert.equal(planAdmin(owed("confirmed"), "prepare", {}, products(), now).patch.legacyReview, "owed");
  assert.equal(planAdmin(owed("confirmed"), "ship", {}, products(), now).patch.legacyReview, null);
  assert.equal(planAdmin(owed("preparing"), "ship", {}, products(), now).patch.legacyReview, null);
  assert.equal(planAdmin(owed("shipped"), "deliver", {}, products(), now).patch.legacyReview, null);
  assert.equal(planAdmin(owed("confirmed"), "deliver", {}, products(), now).patch.legacyReview, null);
  const unknown = noStockFlag({ status: "confirmed", legacyReview: "unknown" });
  assert.equal(planAdmin(unknown, "prepare", {}, products(), now).patch.legacyReview, "unknown");
  assert.equal(planAdmin(noStockFlag({ status: "preparing", legacyReview: "unknown" }), "ship", {}, products(), now).patch.legacyReview, null);
  assert.equal(planAdmin(owed("preparing"), "revert", {}, products(), now).patch.legacyReview, "owed");
  // customer cancel of an order owed stock
  assert.equal(planCustomer(order({ stockDeducted: false, legacyReview: "unpaid" }), "cancel", {}, products(), now).patch.legacyReview, null);
});

test("a move leaves legacyReview out when the order has none, and keeps a value the move already set", () => {
  assert.equal("legacyReview" in planAdmin(order({ status: "confirmed" }), "prepare", {}, products(), now).patch, false);
  assert.equal("legacyReview" in planAdmin(order({ status: "confirmed" }), "cancel", {}, products(), now).patch, false);
  assert.equal(planAdmin(order({ stockDeducted: false, legacyReview: "unpaid" }), "confirm", {}, products(), now).patch.legacyReview, null);
  const mn = planAdmin(noStockFlag({ status: "confirmed", legacyReview: "unknown" }), "markNotHeld", {}, products(), now);
  assert.equal(mn.patch.legacyReview, "owed");
});

// ---------- markHeld / markNotHeld only on active orders ----------

test("markHeld and markNotHeld are refused outside the active statuses", () => {
  for (const s of ["shipped", "delivered", "cancelled"]) for (const a of ["markHeld", "markNotHeld"]) {
    assert.deepEqual(planAdmin(noStockFlag({ status: s }), a, {}, products(), now), { ok: false, code: "bad_transition" }, `${a} from ${s}`);
  }
  for (const s of ["pending_payment", "payment_submitted", "confirmed", "preparing"]) for (const a of ["markHeld", "markNotHeld"]) {
    assert.equal(planAdmin(noStockFlag({ status: s }), a, {}, products(), now).ok, true, `${a} from ${s}`);
  }
});

// ---------- old orders without deliveryMethod ----------

test("an old order without deliveryMethod is treated as a delivery order", () => {
  const old = order({ shipping: 0, total: 40 }); delete old.deliveryMethod;
  const r = planCustomer(old, "edit", { lines: [{ id: "puff", qty: 1 }] }, products(), now);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.patch.shipping, 9); assert.equal(r.patch.total, 29);
  const v = publicView(old, now);
  assert.equal(v.shipRate, 9); assert.equal(v.deliveryMethod, null);
});

// ---------- coupon: active and expiry ----------

test("a coupon must be active and unexpired, however its expiry is written", () => {
  const promo = extra => ({ code: "TEN", type: "percent", value: 10, minOrder: 0, active: true, ...extra });
  const code = (p, over = { promoCode: "ten", lines: [{ id: "puff", qty: 5 }], expectedTotal: 99 }) => create(over, { promo: p });
  assert.equal(code(promo()).ok, true);
  assert.equal(code(promo({ active: undefined })).code, "bad_promo");
  assert.equal(code(promo({ active: false })).code, "bad_promo");
  assert.equal(code(promo({ active: "yes" })).code, "bad_promo");
  assert.equal(code(promo({ expiresAt: "2020-01-01" })).code, "bad_promo");
  assert.equal(code(promo({ expiresAt: "2999-01-01" })).ok, true);
  assert.equal(code(promo({ expiresAt: new Date(now - 1).toISOString() })).code, "bad_promo");
  assert.equal(code(promo({ expiresAt: new Date(now + DAY).toISOString() })).ok, true);
  assert.equal(code(promo({ expiresAt: new Date(now - 1) })).code, "bad_promo");
  assert.equal(code(promo({ expiresAt: { toMillis: () => now - 1 } })).code, "bad_promo");
  assert.equal(code(promo({ expiresAt: { toMillis: () => now + DAY } })).ok, true);
  assert.equal(code(promo({ expiresAt: now + DAY })).ok, true);
  assert.equal(code(promo({ expiresAt: "not a date" })).code, "bad_promo");
  assert.equal(code(promo({ expiresAt: {} })).code, "bad_promo");
  assert.equal(code(promo({ expiresAt: NaN })).code, "bad_promo");
  // no expiry: absent, null or empty (the customer page treats all three as no expiry)
  for (const none of [undefined, null, ""]) assert.equal(code(promo({ expiresAt: none })).ok, true, String(none));
});

// ---------- edit and create: line count and duplicate lines ----------

test("edit refuses more than 100 lines and creates no partial result", () => {
  const many = n => Array.from({ length: n }, () => ({ id: "puff", qty: 1 }));
  assert.deepEqual(planCustomer(order(), "edit", { lines: many(101) }, products(), now), { ok: false, code: "bad_input", detail: { field: "lines" } });
  assert.notEqual(planCustomer(order(), "edit", { lines: many(100) }, products(), now).code, "bad_input");
  assert.equal(cleanInput(raw({ lines: many(101) })).detail.field, "lines");
});

test("edit adds up lines for the same product and flavor", () => {
  const r = planCustomer(order(), "edit", { lines: [{ id: "puff", qty: 1 }, { id: "puff", qty: 2 }], expectedTotal: 69 }, products(), now);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.patch.items, [{ id: "puff", name: "퍼프", price: 20, qty: 3 }]);
  assert.equal(r.patch.subtotal, 60); assert.equal(r.patch.total, 69);
  assert.deepEqual(r.writes, { puff: { stock: 9 } });
  assert.deepEqual(r.stockLog.map(x => [x.productId, x.delta]), [["puff", -1]]);
});

test("edit does not stock the same flavor twice, and a merged total over 999 is refused", () => {
  const prods = products(); prods.puff.stock = 5;
  const r = planCustomer(order(), "edit", { lines: [{ id: "puff", qty: 4 }, { id: "puff", qty: 4 }] }, prods, now);
  assert.equal(r.code, "out_of_stock");
  assert.deepEqual(r.detail.issues.map(i => [i.available, i.wanted]), [[5, 6]]); // 8 wanted, the held 2 given back: net 6 against the 5 in stock
  assert.deepEqual(planCustomer(order(), "edit", { lines: [{ id: "puff", qty: 600 }, { id: "puff", qty: 400 }] }, products(), now), { ok: false, code: "bad_qty", detail: { id: "puff" } });
  assert.equal(planCustomer(order(), "edit", { lines: [{ id: "puff", qty: 500 }, { id: "puff", qty: 499 }] }, products(), now).code, "out_of_stock");
});

test("different flavors of a mix-and-match product are not merged; the same flavor is", () => {
  const lines = [{ id: "noodle", variant: "A", qty: 1 }, { id: "noodle", variant: "B", qty: 1 }, { id: "noodle", variant: "A", qty: 1 }];
  const e = planCustomer(order(), "edit", { lines }, products(), now);
  assert.equal(e.ok, true, JSON.stringify(e));
  assert.deepEqual(e.patch.items.map(i => [i.variant, i.qty, i.price]), [["A", 2, 8], ["B", 1, 8]]);
  const c = cleanInput(raw({ lines }));
  assert.deepEqual(c.input.lines, [{ id: "noodle", variant: "A", qty: 2 }, { id: "noodle", variant: "B", qty: 1 }]);
});

test("cleanInput adds up repeated lines and refuses a merged quantity over 999", () => {
  assert.deepEqual(input({ lines: [{ id: "puff", qty: 1 }, { id: "noodle", variant: "A", qty: 2 }, { id: "puff", qty: 2 }] }).lines,
    [{ id: "puff", qty: 3 }, { id: "noodle", variant: "A", qty: 2 }]);
  assert.deepEqual(cleanInput(raw({ lines: [{ id: "puff", qty: 600 }, { id: "puff", qty: 400 }] })), { ok: false, code: "bad_qty", detail: { id: "puff" } });
  // a bad quantity is left for computeTotals to name; it is not merged away
  const odd = input({ lines: [{ id: "puff", qty: 1.5 }, { id: "puff", qty: 1 }] });
  assert.equal(odd.lines.length, 2);
  const created = create({ lines: [{ id: "puff", qty: 1 }, { id: "puff", qty: 1 }], expectedTotal: 49 });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.deepEqual(created.writes, { puff: { stock: 8 } });
});

// ---------- an old order with an odd items list needs a person ----------

test("confirm, hold and revive on an order with unreadable items fail with needs_review and write nothing", () => {
  const oddItems = [[{ id: "puff", qty: -5 }], [{ id: "puff", qty: "x" }], [{ id: "puff", qty: 0.5 }], [null], [{ id: "puff" }], "puff"];
  for (const items of oddItems) {
    for (const [action, over] of [["confirm", { stockDeducted: false }], ["hold", { stockDeducted: false }], ["revive", { status: "cancelled", stockDeducted: false }]]) {
      const r = planAdmin(order({ ...over, items }), action, {}, products(), now);
      assert.deepEqual(r, { ok: false, code: "needs_review" }, `${action} ${JSON.stringify(items)}`);
    }
  }
});

test("cancel gives back only the readable items of an old order", () => {
  const r = planAdmin(order({ items: [{ id: "puff", qty: -5 }, null, { id: "puff", qty: 2 }] }), "cancel", {}, products(), now);
  assert.equal(r.ok, true); assert.deepEqual(r.writes, { puff: { stock: 12 } });
  assert.equal(planAdmin(order({ items: [null] }), "cancel", {}, products(), now).ok, true);
});

test("a real out-of-stock still says out_of_stock", () => {
  const prods = products(); prods.puff.stock = 1;
  assert.equal(planAdmin(order({ stockDeducted: false }), "confirm", {}, prods, now).code, "out_of_stock");
});

// ---------- products shaped like the real data (variants: []) ----------

test("create, edit and cancel work for a product whose variants is an empty array", () => {
  assert.deepEqual(products().puff.variants, []);
  const c = create();
  assert.equal(c.ok, true); assert.deepEqual(c.writes, { puff: { stock: 8 } });
  assert.deepEqual(c.order.items, [{ id: "puff", name: "퍼프", price: 20, qty: 2 }]);
  assert.equal(planCustomer(c.order, "edit", { lines: [{ id: "puff", qty: 1 }] }, products(), now).writes.puff.stock, 11);
  assert.deepEqual(planCustomer(c.order, "cancel", {}, products(), now).writes, { puff: { stock: 12 } });
});

// ---------- phone digits and promo rule (B2 fixes) ----------

test("phoneDigitsOf keeps the 10 digits of a US number however it is written", () => {
  for (const p of ["(714) 555-0100", "714-555-0100", "714.555.0100", "7145550100", "+1 714 555 0100", "1-714-555-0100"])
    assert.equal(phoneDigitsOf(p), "7145550100", p);
  assert.equal(phoneDigitsOf(""), "");
  assert.equal(phoneDigitsOf(undefined), "");
  assert.equal(phoneDigitsOf("+82 10 1234 5678"), "821012345678");
});

test("cleanInput and planCreate keep phoneDigits next to the phone as typed", () => {
  assert.equal(input({ phone: "714-555-0100" }).phoneDigits, "7145550100");
  assert.equal(input().phoneDigits, "7145550100");
  const o = create({ phone: "+1 (714) 555-0100" }).order;
  assert.equal(o.phone, "+1 (714) 555-0100");
  assert.equal(o.phoneDigits, "7145550100");
});

test("promoUsable is the coupon rule planCreate uses", () => {
  const p = extra => ({ code: "TEN", type: "percent", value: 10, active: true, ...extra });
  assert.equal(promoUsable(p(), now), true);
  assert.equal(promoUsable(null, now), false);
  assert.equal(promoUsable(p({ active: "yes" }), now), false);
  assert.equal(promoUsable(p({ expiresAt: now }), now), true);
  assert.equal(promoUsable(p({ expiresAt: now - 1 }), now), false);
  assert.equal(promoUsable(p({ expiresAt: { toMillis: () => now - 1 } }), now), false);
  assert.equal(promoUsable(p({ expiresAt: "not a date" }), now), false);
  for (const none of [undefined, null, ""]) assert.equal(promoUsable(p({ expiresAt: none }), now), true);
});

// ---------- addr2 (optional apt / suite / unit line) ----------

test("addr2 is optional, upper-cased and trimmed, and kept on a shipped order; no addr2 means no field at all", () => {
  assert.equal(input().addr2, ""); // missing: empty input
  assert.equal(input({ addr2: "  apt 204 " }).addr2, "APT 204");
  assert.equal(input({ addr2: 5 }).addr2, ""); // not a string: treated as empty, like the street
  assert.deepEqual(create({ addr2: "apt 204" }).order.customer, { name: "TEST BUYER", address: "1 TEST ST", addr2: "APT 204", city: "IRVINE", state: "CA", zip: "92618", gateCode: "" });
  assert.equal("addr2" in create().order.customer, false); // an order without it looks exactly like an old one
  assert.equal("addr2" in create({ addr2: "   " }).order.customer, false);
});

test("addr2 over 40 characters is refused as bad_input addr2; 40 is fine; pickup drops it", () => {
  const bad = cleanInput(raw({ addr2: "x".repeat(41) }));
  assert.equal(bad.ok, false); assert.equal(bad.code, "bad_input"); assert.equal(bad.detail.field, "addr2");
  assert.equal(input({ addr2: "x".repeat(40) }).addr2.length, 40);
  assert.equal(input({ deliveryMethod: "buena_park", addr2: "apt 5" }).addr2, "");
  assert.equal("addr2" in create({ deliveryMethod: "buena_park", addr2: "apt 5", expectedTotal: 40 }).order.customer, false);
});

test("the customer view never carries addr2", () => {
  const v = publicView(create({ addr2: "apt 204" }).order, now);
  assert.ok(!JSON.stringify(v).includes("APT 204"));
});

// ---------- owner-only fields never reach a customer ----------

const OWNER_FIELDS = { adminNote: "NOTE-SECRET-door-code", notices: [{ kind: "pay", method: "email", at: now }], archived: true, archivedAt: now };
const PUBLIC_KEYS = [
  "orderNum", "code", "status", "expired", "lang", "items", "subtotal", "discount", "shipping", "shipRate", "total", "promo",
  "deliveryMethod", "city", "state", "phoneLast4", "firstName", "payDeadline", "createdAt", "trackingNum", "paymentMethod",
  "showPayInfo", "canPay", "canEdit", "canCancel", "emailed", "fulfillMethod", "refunds",
].sort();

test("customer order view never carries adminNote/notices/archived/archivedAt", () => {
  for (const status of STATUSES) {
    const o = order({ status, ...OWNER_FIELDS });
    const v = publicView(o, now);
    for (const k of Object.keys(OWNER_FIELDS)) assert.ok(!(k in v), `${status}: ${k} in the view`);
    const text = JSON.stringify(v);
    assert.ok(!text.includes("NOTE-SECRET"), `${status}: note text in the view`);
    assert.ok(!/notices|archived|adminNote/.test(text), `${status}: owner field name in the view`);
  }
});

test("customer order view has exactly the whitelisted keys, so a new order field stays private until someone lists it", () => {
  const withExtra = order({ ...OWNER_FIELDS, somethingNew: "x", internalFlag: true });
  assert.deepEqual(Object.keys(publicView(withExtra, now)).sort(), PUBLIC_KEYS);
  assert.deepEqual(Object.keys(publicView(order(), now)).sort(), PUBLIC_KEYS);
});

test("customer actions keep the owner fields out of their results too", () => {
  const o = order({ status: "pending_payment", ...OWNER_FIELDS });
  for (const [action, payload] of [["paid", { paymentMethod: "venmo", senderName: "Sender" }], ["cancel", {}]]) {
    const r = planCustomer(o, action, payload, products(), now);
    assert.equal(r.ok, true, action);
    const v = publicView({ ...o, ...r.patch }, now);
    assert.ok(!/notices|archived|adminNote|NOTE-SECRET/.test(JSON.stringify(v)), action);
    for (const k of Object.keys(OWNER_FIELDS)) assert.ok(!(k in r.patch), `${action} patch must not write ${k}`);
  }
});

test("publicView says only whether the order mail went out, never the record", () => {
  assert.equal(publicView(order(), now).emailed, false);
  for (const state of ["sending", "failed", "limit"]) assert.equal(publicView(order({ autoMail: { order: { state, at: now } } }), now).emailed, false, state);
  assert.equal(publicView(order({ autoMail: { receipt: { state: "sent", at: now } } }), now).emailed, false);
  const v = publicView(order({ autoMail: { order: { state: "sent", at: now } }, notFoundAt: now, adminNote: "memo", notices: [], archived: true }), now);
  assert.equal(v.emailed, true);
  for (const key of ["autoMail", "notFoundAt", "adminNote", "notices", "archived"]) assert.equal(key in v, false, key);
});

test("notFound marks its own time; going back a step clears the mark", () => {
  const nf = planAdmin(order({ status: "payment_submitted" }), "notFound", {}, products(), now);
  assert.equal(nf.patch.notFoundAt, now);
  const back = planAdmin(order({ status: "payment_submitted", notFoundAt: now - 5 }), "revert", {}, products(), now);
  assert.equal(back.patch.notFoundAt, null);
  assert.equal("notFoundAt" in planAdmin(order({ status: "payment_submitted" }), "revert", {}, products(), now).patch, false);
});

test("a reissued link: the order mail counts as sent only if it went out after the new link was made", () => {
  const sentAt = at => ({ order: { state: "sent", at } });
  const view = over => publicView(order(over), now);
  assert.equal(view({ autoMail: sentAt(now - 1), linkReissuedAt: now }).emailed, false, "the mail holds the old link");
  assert.equal(view({ autoMail: sentAt(now), linkReissuedAt: now }).emailed, true, "same instant: the new link came first");
  assert.equal(view({ autoMail: sentAt(now + 1), linkReissuedAt: now }).emailed, true);
  assert.equal(view({ autoMail: sentAt(now - 1) }).emailed, true);
  assert.equal("linkReissuedAt" in view({ linkReissuedAt: now }), false);
  const r = planAdmin(order(), "reissueLink", { token: "n".repeat(43) }, products(), now);
  assert.equal(r.patch.linkReissuedAt, now);
});

test("admin cancel with expectStatus: refused with changed_since when the order moved on; without it as before", () => {
  const paid = order({ status: "payment_submitted" });
  const r = planAdmin(paid, "cancel", { expectStatus: "pending_payment" }, products(), now);
  assert.deepEqual(r, { ok: false, code: "changed_since" }); // no patch, no stock writes
  // same answer when the order is already cancelled
  assert.equal(planAdmin(order({ status: "cancelled", stockDeducted: false }), "cancel", { expectStatus: "pending_payment" }, products(), now).code, "changed_since");
  for (const status of ["pending_payment", "payment_submitted", "confirmed"]) {
    const same = planAdmin(order({ status }), "cancel", { expectStatus: status }, products(), now);
    assert.equal(same.ok, true, status);
    assert.equal(same.patch.status, "cancelled");
  }
  assert.equal(planAdmin(paid, "cancel", {}, products(), now).ok, true);
  assert.equal(planAdmin(paid, "cancel", undefined, products(), now).ok, true);
  // other actions do not look at it
  assert.equal(planAdmin(paid, "confirm", { expectStatus: "pending_payment" }, products(), now).ok, true);
});
