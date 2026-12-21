// Order store against the Firestore emulator: `npm run test:emu`.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Timestamp } from "firebase-admin/firestore";
import { makeCode } from "../../server/orderCode.js";
import { hitRate } from "../../server/rateLimit.js";
import {
  createOrder, getView, customerAction, adminAction, adjustStock, applyTracking, checkPromo,
} from "../../server/store.js";
import {
  requireEmulators, db, clearFirestore, seedProduct, stockOf, variantStock, valid, orderByToken, countDocs, seedOrder,
} from "./helpers.js";

const now = Date.now();
const HOUR = 3600000;
const opts = (over = {}) => ({ now, ip: "198.51.100.7", ...over });
const ok = r => { assert.equal(r.ok, true, JSON.stringify(r)); return r; };

before(requireEmulators);
beforeEach(async () => {
  await clearFirestore();
  await seedProduct("puff", { price: 20, stock: 1 });
});

test("create then getView: stock is held, the order has a 43-character token and its code is reserved", async () => {
  const r = ok(await createOrder(db(), valid(), opts()));
  assert.equal(r.view.total, 29);
  assert.equal(r.token.length, 43);
  assert.match(r.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await stockOf("puff"), 0);
  const stored = await orderByToken(r.token);
  assert.equal(stored.stockDeducted, true);
  assert.equal(stored.status, "pending_payment");
  assert.ok(stored.createdAt instanceof Timestamp && stored.payDeadline instanceof Timestamp && stored.updatedAt instanceof Timestamp);
  assert.equal(stored.payDeadline.toMillis(), now + 86400000);
  assert.equal(stored.cancelledAt, null);
  assert.equal(stored.orderNum, r.view.code);
  assert.deepEqual((await db().doc(`orderCodes/${r.view.code}`).get()).data(), { orderId: stored.id });
  const v = await getView(db(), r.token, now);
  assert.deepEqual(v, r.view);
});

test("two creates for the last unit: exactly one ok", async () => {
  const rs = await Promise.all([createOrder(db(), valid(), opts()), createOrder(db(), valid(), opts())]);
  assert.equal(rs.filter(r => r.ok).length, 1, JSON.stringify(rs));
  assert.equal(rs.find(r => !r.ok).code, "out_of_stock");
  assert.equal(await stockOf("puff"), 0);
  assert.equal(await countDocs("orders"), 1);
});

test("same requestId twice creates one order and takes stock once", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  const raw = valid();
  const [a, b] = await Promise.all([createOrder(db(), raw, opts()), createOrder(db(), raw, opts())]);
  ok(a); ok(b);
  assert.equal(a.token, b.token);
  assert.equal(await countDocs("orders"), 1);
  assert.equal(await stockOf("puff"), 4);
});

test("same requestId with another email is bad_input", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  const raw = valid();
  ok(await createOrder(db(), raw, opts()));
  const r = await createOrder(db(), { ...raw, email: "someone-else@example.test" }, opts());
  assert.deepEqual(r, { ok: false, code: "bad_input", detail: { field: "requestId" } });
  assert.equal(await stockOf("puff"), 4);
});

test("third unpaid order for the same email or phone is too_many_open", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  const first = valid({ email: "a@example.test" });
  ok(await createOrder(db(), first, opts()));
  ok(await createOrder(db(), valid({ email: "a@example.test", phone: first.phone }), opts()));
  assert.equal((await createOrder(db(), valid({ email: "a@example.test" }), opts())).code, "too_many_open");
  assert.equal((await createOrder(db(), valid({ phone: first.phone }), opts())).code, "too_many_open");
  assert.equal(await stockOf("puff"), 3);
});

test("a paid or cancelled order does not count as open", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  const a = ok(await createOrder(db(), valid({ email: "c@example.test" }), opts()));
  const b = ok(await createOrder(db(), valid({ email: "c@example.test" }), opts()));
  ok(await customerAction(db(), a.token, "cancel", {}, now));
  ok(await customerAction(db(), b.token, "paid", { paymentMethod: "zelle" }, now));
  ok(await createOrder(db(), valid({ email: "c@example.test" }), opts()));
});

test("double cancel gives stock back once", async () => {
  await seedProduct("puff", { price: 20, stock: 3 });
  const r = ok(await createOrder(db(), valid(), opts()));
  assert.equal(await stockOf("puff"), 2);
  const rs = await Promise.all([customerAction(db(), r.token, "cancel", {}, now), customerAction(db(), r.token, "cancel", {}, now)]);
  assert.equal(rs.filter(x => x.ok).length, 1, JSON.stringify(rs));
  assert.equal(rs.find(x => !x.ok).code, "not_cancellable");
  assert.equal(await stockOf("puff"), 3);
  const stored = await orderByToken(r.token);
  assert.equal(stored.status, "cancelled");
  assert.equal(stored.stockDeducted, false);
  assert.ok(stored.cancelledAt instanceof Timestamp);
});

test("edit with too little stock leaves order and stock unchanged", async () => {
  const r = ok(await createOrder(db(), valid(), opts()));
  const before = await orderByToken(r.token);
  const e = await customerAction(db(), r.token, "edit", { lines: [{ id: "puff", qty: 3 }] }, now);
  assert.equal(e.code, "out_of_stock");
  assert.deepEqual(await orderByToken(r.token), before);
  assert.equal(await stockOf("puff"), 0);
});

test("edit within stock moves stock and returns the new view", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  const r = ok(await createOrder(db(), valid(), opts()));
  const e = ok(await customerAction(db(), r.token, "edit", { lines: [{ id: "puff", qty: 3 }], expectedTotal: 69 }, now));
  assert.equal(e.view.total, 69);
  assert.equal(await stockOf("puff"), 2);
});

test("a created order writes one event and one stockLog row per stock change, with the order id on the stockLog rows", async () => {
  await seedProduct("bar", { price: 5, stock: 4 });
  const r = ok(await createOrder(db(), valid({ lines: [{ id: "puff", qty: 1 }, { id: "bar", qty: 2 }], expectedTotal: 39 }), opts()));
  const stored = await orderByToken(r.token);
  const events = (await db().collection(`orders/${stored.id}/events`).get()).docs.map(d => d.data());
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "create");
  assert.ok(events[0].at instanceof Timestamp);
  const log = (await db().collection("stockLog").get()).docs.map(d => d.data());
  assert.equal(log.length, 2);
  assert.ok(log.every(row => row.orderId === stored.id && row.reason === "create" && row.at instanceof Timestamp));
  assert.deepEqual(log.map(row => [row.productId, row.delta]).sort(), [["bar", -2], ["puff", -1]]);
});

test("admin confirm on an order with stockDeducted false takes stock; with stock 0 fails with out_of_stock and writes nothing", async () => {
  await seedProduct("puff", { price: 20, stock: 2 });
  const id = await seedOrder({ status: "pending_payment", stockDeducted: false, createdAt: Timestamp.fromMillis(now - HOUR) });
  ok(await adminAction(db(), id, "confirm", {}, now));
  assert.equal(await stockOf("puff"), 1);
  const after = (await db().doc(`orders/${id}`).get()).data();
  assert.equal(after.status, "confirmed");
  assert.equal(after.stockDeducted, true);
  assert.equal(await countDocs("stockLog"), 1);

  await seedProduct("puff", { price: 20, stock: 0 });
  const id2 = await seedOrder({ status: "payment_submitted", stockDeducted: false });
  const before = (await db().doc(`orders/${id2}`).get()).data();
  assert.equal((await adminAction(db(), id2, "confirm", {}, now)).code, "out_of_stock");
  assert.deepEqual((await db().doc(`orders/${id2}`).get()).data(), before);
  assert.equal(await stockOf("puff"), 0);
  assert.equal(await countDocs("stockLog"), 1);
  assert.equal(await countDocs(`orders/${id2}/events`), 0);
});

test("orders with no stockDeducted field: confirm and cancel fail with needs_review and change nothing; prepare works; markHeld then confirm works", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  const sub = await seedOrder({ status: "payment_submitted" });
  const before = (await db().doc(`orders/${sub}`).get()).data();
  assert.equal((await adminAction(db(), sub, "confirm", {}, now)).code, "needs_review");
  assert.equal((await adminAction(db(), sub, "cancel", {}, now)).code, "needs_review");
  assert.deepEqual((await db().doc(`orders/${sub}`).get()).data(), before);
  assert.equal(await stockOf("puff"), 5);

  const conf = await seedOrder({ status: "confirmed" });
  ok(await adminAction(db(), conf, "prepare", {}, now));
  assert.equal((await db().doc(`orders/${conf}`).get()).data().status, "preparing");

  ok(await adminAction(db(), sub, "markHeld", {}, now));
  ok(await adminAction(db(), sub, "confirm", {}, now));
  const after = (await db().doc(`orders/${sub}`).get()).data();
  assert.equal(after.status, "confirmed");
  assert.equal(after.stockDeducted, true);
  assert.equal(await stockOf("puff"), 5);
  assert.equal(await countDocs("stockLog"), 0);
});

test("a cancelled order's stock is given back to the right flavor", async () => {
  await seedProduct("snack", { price: 6, variants: [{ label: "Apple", price: 6, stock: 5 }, { label: "Pear", price: 6, stock: 5 }] });
  const r = ok(await createOrder(db(), valid({ lines: [{ id: "snack", variant: "Apple", qty: 2 }, { id: "snack", variant: "Pear", qty: 1 }], expectedTotal: 27 }), opts()));
  assert.equal(await variantStock("snack", "Apple"), 3);
  assert.equal(await variantStock("snack", "Pear"), 4);
  ok(await customerAction(db(), r.token, "cancel", {}, now));
  assert.equal(await variantStock("snack", "Apple"), 5);
  assert.equal(await variantStock("snack", "Pear"), 5);
});

test("paid keeps the stored times as Timestamps and the view follows", async () => {
  const r = ok(await createOrder(db(), valid(), opts()));
  const p = ok(await customerAction(db(), r.token, "paid", { paymentMethod: "venmo", senderName: "T B" }, now + 1000));
  assert.equal(p.view.status, "payment_submitted");
  const stored = await orderByToken(r.token);
  assert.ok(stored.payDeadline instanceof Timestamp && stored.createdAt instanceof Timestamp);
  assert.equal(stored.updatedAt.toMillis(), now + 1000);
  assert.equal(stored.paymentStatus, "submitted");
});

test("an old order with a Timestamp createdAt and no payDeadline can be viewed", async () => {
  const id = await seedOrder({ status: "confirmed", stockDeducted: true, createdAt: Timestamp.fromMillis(now - HOUR) });
  const token = (await db().doc(`orders/${id}`).get()).data().token;
  const v = await getView(db(), token, now);
  assert.equal(v.status, "confirmed");
  assert.equal(v.createdAt, now - HOUR);
  assert.equal(v.payDeadline, null);
});

test("unknown token: getView is null and customerAction is not_found", async () => {
  const t = "A".repeat(43);
  assert.equal(await getView(db(), t, now), null);
  assert.deepEqual(await customerAction(db(), t, "cancel", {}, now), { ok: false, code: "not_found" });
  assert.deepEqual(await adminAction(db(), "nope", "confirm", {}, now), { ok: false, code: "not_found" });
});

test("reissueLink gives the order a new token and the old one stops working", async () => {
  const r = ok(await createOrder(db(), valid(), opts()));
  const stored = await orderByToken(r.token);
  const x = ok(await adminAction(db(), stored.id, "reissueLink", {}, now));
  assert.match(x.token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(x.token, r.token);
  assert.equal(await getView(db(), r.token, now), null);
  assert.equal((await getView(db(), x.token, now)).code, r.view.code);
});

test("adjustStock: delta below zero is would_go_negative and changes nothing; a positive delta writes a stockLog row with the admin as actor", async () => {
  assert.deepEqual(await adjustStock(db(), { productId: "puff", delta: -99 }, now, "admin"), { ok: false, code: "would_go_negative" });
  assert.equal(await stockOf("puff"), 1);
  assert.equal(await countDocs("stockLog"), 0);
  assert.deepEqual(await adjustStock(db(), { productId: "puff", delta: 3 }, now, "admin"), { ok: true, stock: 4 });
  assert.equal(await stockOf("puff"), 4);
  const log = (await db().collection("stockLog").get()).docs.map(d => d.data());
  assert.equal(log.length, 1);
  assert.equal(log[0].actor, "admin");
  assert.equal(log[0].reason, "admin_adjust");
  assert.equal(log[0].delta, 3);
  assert.equal(log[0].productId, "puff");
  assert.equal(log[0].variant, null);
  assert.equal(log[0].orderId, null);
});

test("adjustStock changes one flavor, and refuses an unknown product or flavor and a non-integer delta", async () => {
  await seedProduct("snack", { price: 6, variants: [{ label: "Apple", price: 6, stock: 5 }, { label: "Pear", price: 6, stock: 5 }] });
  assert.deepEqual(await adjustStock(db(), { productId: "snack", variant: "Pear", delta: -2 }, now, "admin"), { ok: true, stock: 3 });
  assert.equal(await variantStock("snack", "Apple"), 5);
  assert.equal((await adjustStock(db(), { productId: "snack", variant: "Kiwi", delta: 1 }, now, "admin")).code, "not_found");
  assert.equal((await adjustStock(db(), { productId: "ghost", delta: 1 }, now, "admin")).code, "not_found");
  assert.equal((await adjustStock(db(), { productId: "puff", delta: 1.5 }, now, "admin")).code, "bad_input");
  assert.equal((await adjustStock(db(), { productId: "puff", delta: 0 }, now, "admin")).code, "bad_input");
  assert.equal((await adjustStock(db(), { productId: "a/b", delta: 1 }, now, "admin")).code, "not_found");
});

test("adjustStock on a product with flavors needs the flavor; a product without flavors has none", async () => {
  await seedProduct("snack", { price: 6, stock: 9, variants: [{ label: "Apple", price: 6, stock: 5 }] });
  await seedProduct("plain", { price: 6, stock: 2, variants: [] });
  for (const variant of [undefined, null, ""]) {
    assert.deepEqual(await adjustStock(db(), { productId: "snack", variant, delta: 1 }, now, "admin"), { ok: false, code: "bad_input", detail: { field: "variant" } }, String(variant));
  }
  assert.equal(await stockOf("snack"), 9);
  assert.equal((await adjustStock(db(), { productId: "plain", variant: "Apple", delta: 1 }, now, "admin")).code, "not_found");
  assert.equal((await adjustStock(db(), { productId: "puff", variant: "Apple", delta: 1 }, now, "admin")).code, "not_found");
  assert.deepEqual(await adjustStock(db(), { productId: "plain", variant: "", delta: 1 }, now, "admin"), { ok: true, stock: 3 });
  assert.equal(await countDocs("stockLog"), 1);
});

test("a tracking row finds an old order by its short code as well as by its old order number", async () => {
  const id = await seedOrder({ orderNum: "NM-5001", code: "N-48273", status: "confirmed", stockDeducted: true });
  const r = await applyTracking(db(), [{ orderNum: "N-48273", trackingNum: "1Z777" }, { orderNum: "N-99999", trackingNum: "1Z778" }], now);
  assert.deepEqual(r.matched, [{ orderNum: "N-48273", kind: "shipped" }]);
  assert.deepEqual(r.skipped, [{ orderNum: "N-99999", reason: "not_found" }]);
  assert.equal((await db().doc(`orders/${id}`).get()).data().status, "shipped");
});

test("tracking rows ship only confirmed and preparing orders and list the skipped ones with a reason", async () => {
  const conf = await seedOrder({ orderNum: "NM-1001", status: "confirmed", stockDeducted: true });
  const prep = await seedOrder({ orderNum: "N-12345", status: "preparing", stockDeducted: true });
  await seedOrder({ orderNum: "NM-1002", status: "pending_payment", stockDeducted: true });
  await seedOrder({ orderNum: "NM-1004", status: "payment_submitted", stockDeducted: true });
  await seedOrder({ orderNum: "NM-1005", status: "cancelled", stockDeducted: false });
  const r = await applyTracking(db(), [
    { orderNum: "NM-1001", trackingNum: "1Z999" },
    { orderNum: "N-12345", trackingNum: "9400111" },
    { orderNum: "NM-1002", trackingNum: "1Z111" },
    { orderNum: "NM-1004", trackingNum: "1Z112" },
    { orderNum: "NM-1005", trackingNum: "1Z113" },
    { orderNum: "N-00000", trackingNum: "1Z333" },
  ], now);
  assert.deepEqual(r.matched, [{ orderNum: "NM-1001", kind: "shipped" }, { orderNum: "N-12345", kind: "shipped" }]);
  assert.deepEqual(r.skipped, [
    { orderNum: "NM-1002", reason: "bad_transition" },
    { orderNum: "NM-1004", reason: "bad_transition" },
    { orderNum: "NM-1005", reason: "bad_transition" },
    { orderNum: "N-00000", reason: "not_found" },
  ]);
  const c = (await db().doc(`orders/${conf}`).get()).data();
  assert.equal(c.status, "shipped");
  assert.equal(c.trackingNum, "1Z999");
  assert.equal((await db().doc(`orders/${prep}`).get()).data().status, "shipped");
});

test("tracking on a shipped or delivered order only changes the number, and an equal number changes nothing", async () => {
  await seedProduct("puff", { price: 20, stock: 7 });
  const shipped = await seedOrder({ orderNum: "NM-2001", status: "shipped", stockDeducted: true, trackingNum: "OLD1" });
  const delivered = await seedOrder({ orderNum: "NM-2002", status: "delivered", stockDeducted: true, trackingNum: "OLD2" });
  const same = await seedOrder({ orderNum: "NM-2003", status: "shipped", stockDeducted: true, trackingNum: "KEEP" });
  const beforeSame = (await db().doc(`orders/${same}`).get()).data();
  const r = await applyTracking(db(), [
    { orderNum: "NM-2001", trackingNum: "NEW1" },
    { orderNum: "NM-2002", trackingNum: "NEW2" },
    { orderNum: "NM-2003", trackingNum: "KEEP" },
  ], now);
  assert.deepEqual(r.matched, [
    { orderNum: "NM-2001", kind: "tracking_updated" },
    { orderNum: "NM-2002", kind: "tracking_updated" },
    { orderNum: "NM-2003", kind: "unchanged" },
  ]);
  assert.deepEqual(r.skipped, []);
  const s1 = (await db().doc(`orders/${shipped}`).get()).data();
  assert.equal(s1.status, "shipped");
  assert.equal(s1.trackingNum, "NEW1");
  const d1 = (await db().doc(`orders/${delivered}`).get()).data();
  assert.equal(d1.status, "delivered");
  assert.equal(d1.trackingNum, "NEW2");
  assert.deepEqual((await db().doc(`orders/${same}`).get()).data(), beforeSame);
  assert.equal(await stockOf("puff"), 7);
  assert.equal(await countDocs("stockLog"), 0);
  const ev = (await db().collection(`orders/${shipped}/events`).get()).docs.map(d => d.data());
  assert.deepEqual(ev.map(e => e.type), ["setTracking"]);
  assert.equal(await countDocs(`orders/${same}/events`), 0);
});

test("a repeated order number is handled once, and a tracking number over 40 characters is refused, not cut", async () => {
  const id = await seedOrder({ orderNum: "NM-3001", status: "confirmed", stockDeducted: true });
  const other = await seedOrder({ orderNum: "NM-3002", status: "confirmed", stockDeducted: true });
  const r = await applyTracking(db(), [
    { orderNum: "NM-3001", trackingNum: "FIRST" },
    { orderNum: "NM-3001", trackingNum: "SECOND" },
    { orderNum: "NM-3002", trackingNum: "X".repeat(41) },
  ], now);
  assert.deepEqual(r.matched, [{ orderNum: "NM-3001", kind: "shipped" }]);
  assert.deepEqual(r.skipped, [{ orderNum: "NM-3001", reason: "duplicate_row" }, { orderNum: "NM-3002", reason: "tracking_too_long" }]);
  assert.equal((await db().doc(`orders/${id}`).get()).data().trackingNum, "FIRST");
  const o = (await db().doc(`orders/${other}`).get()).data();
  assert.equal(o.status, "confirmed");
  assert.equal(o.trackingNum, "");
  assert.equal((await applyTracking(db(), [{ orderNum: "NM-3002", trackingNum: "X".repeat(40) }], now)).matched.length, 1);
});

test("tracking refuses more than 500 rows and skips rows without a number", async () => {
  assert.equal((await applyTracking(db(), Array.from({ length: 501 }, () => ({ orderNum: "x", trackingNum: "y" })), now)).code, "bad_input");
  const r = await applyTracking(db(), [{ orderNum: "NM-1", trackingNum: "" }], now);
  assert.deepEqual(r, { ok: true, matched: [], skipped: [{ orderNum: "NM-1", reason: "bad_input" }] });
});

test("the 11th create from one ip within an hour is rate_limited", async () => {
  await seedProduct("puff", { price: 20, stock: 50 });
  for (let i = 0; i < 10; i++) ok(await createOrder(db(), valid(), opts({ ip: "203.0.113.5" })));
  assert.equal((await createOrder(db(), valid(), opts({ ip: "203.0.113.5" }))).code, "rate_limited");
  ok(await createOrder(db(), valid(), opts({ ip: "203.0.113.6" })));
  ok(await createOrder(db(), valid(), opts({ ip: "203.0.113.5", now: now + HOUR + 1 })));
});

test("the 6th create for one email within an hour is rate_limited", async () => {
  await seedProduct("puff", { price: 20, stock: 50 });
  // Cancel each one so the open-unpaid limit does not answer first.
  for (let i = 0; i < 5; i++) {
    const r = ok(await createOrder(db(), valid({ email: "same@example.test" }), opts({ ip: `203.0.113.${20 + i}` })));
    ok(await customerAction(db(), r.token, "cancel", {}, now));
  }
  assert.equal((await createOrder(db(), valid({ email: "same@example.test" }), opts({ ip: "203.0.113.40" }))).code, "rate_limited");
});

test("failed creates do not use up the email's hourly limit", async () => {
  await seedProduct("puff", { price: 20, stock: 1 });
  const mail = { email: "victim@example.test" };
  assert.equal((await createOrder(db(), valid({ ...mail, lines: [{ id: "ghost", qty: 1 }] }), opts())).code, "unknown_product");
  assert.equal((await createOrder(db(), valid({ ...mail, expectedTotal: 1 }), opts())).code, "total_changed");
  assert.equal((await createOrder(db(), valid({ ...mail, lines: [{ id: "puff", qty: 2 }], expectedTotal: 49 }), opts())).code, "out_of_stock");
  assert.equal((await createOrder(db(), valid({ ...mail, promoCode: "NOPE" }), opts())).code, "bad_promo");
  assert.equal((await createOrder(db(), valid({ ...mail, expectedTotal: 2 }), opts())).code, "total_changed");
  ok(await createOrder(db(), valid(mail), opts()));
});

test("the same phone written two ways counts as one phone for the open-order limit, old orders included", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  // An old order: phone only, no phoneDigits.
  await seedOrder({ status: "pending_payment", stockDeducted: true, phone: "714.555.0199", email: "old1@example.test" });
  const r = ok(await createOrder(db(), valid({ phone: "(714) 555-0199" }), opts()));
  assert.equal((await orderByToken(r.token)).phoneDigits, "7145550199");
  assert.equal((await createOrder(db(), valid({ phone: "714-555-0199" }), opts())).code, "too_many_open");
  assert.equal((await createOrder(db(), valid({ phone: "+1 714 555 0199" }), opts())).code, "too_many_open");
});

test("a request record keeps an expiry seven days out", async () => {
  const raw = valid();
  ok(await createOrder(db(), raw, opts()));
  const rec = (await db().doc(`orderRequests/${raw.requestId}`).get()).data();
  assert.ok(rec.expireAt instanceof Timestamp);
  assert.equal(rec.expireAt.toMillis(), now + 7 * 86400000);
});

test("hitRate counts within the window and starts again after it", async () => {
  for (let i = 0; i < 3; i++) assert.equal(await hitRate(db(), "t:k", 3, HOUR, now), true);
  assert.equal(await hitRate(db(), "t:k", 3, HOUR, now + 10), false);
  assert.equal(await hitRate(db(), "t:other", 3, HOUR, now + 10), true);
  assert.equal(await hitRate(db(), "t:k", 3, HOUR, now + HOUR), true);
  // The raw key is never a document id.
  const ids = (await db().collection("rateLimits").get()).docs.map(d => d.id);
  assert.ok(ids.every(id => /^[0-9a-f]{64}$/.test(id)), ids.join());
});

test("a taken short code makes the store try another, then a longer one", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  await db().doc(`orderCodes/${makeCode("7777")}`).set({ orderId: "x" });
  const r = ok(await createOrder(db(), valid(), opts({ randomInt: () => 7 })));
  assert.equal(r.view.code, makeCode("77777"));
  // Now both lengths are taken for this random source.
  const busy = await createOrder(db(), valid(), opts({ randomInt: () => 7 }));
  assert.equal(busy.code, "busy");
  assert.equal(await stockOf("puff"), 4);
});

test("an unknown or inactive promo is bad_promo", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  await db().doc("promos/OFF").set({ code: "OFF", type: "fixed", value: 5, active: false });
  assert.equal(await checkPromo(db(), "OFF", now), null);
  assert.equal(await checkPromo(db(), "NOPE", now), null);
  assert.equal((await createOrder(db(), valid({ promoCode: "OFF", expectedTotal: 24 }), opts())).code, "bad_promo");
  assert.equal((await createOrder(db(), valid({ promoCode: "NOPE", expectedTotal: 24 }), opts())).code, "bad_promo");
  assert.equal(await stockOf("puff"), 5);
});

test("an expired promo is bad_promo", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  await db().doc("promos/OLD").set({ code: "OLD", type: "percent", value: 10, active: true, expiresAt: Timestamp.fromMillis(now - 1000) });
  assert.equal(await checkPromo(db(), "OLD", now), null);
  assert.equal((await createOrder(db(), valid({ promoCode: "OLD", expectedTotal: 27 }), opts())).code, "bad_promo");
});

test("an active promo is found by code in any case and priced into the order", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  await db().doc("promos/TEN").set({ code: "TEN", type: "percent", value: 10, active: true, minOrder: 0 });
  assert.deepEqual(await checkPromo(db(), " ten ", now), { code: "TEN", type: "percent", value: 10, minOrder: 0 });
  const r = ok(await createOrder(db(), valid({ promoCode: "ten", expectedTotal: 27 }), opts()));
  assert.equal(r.view.discount, 2);
  assert.equal(await checkPromo(db(), "a/b", now), null);
});

test("planner refusals pass through: promo_min_order and total_changed", async () => {
  await seedProduct("puff", { price: 20, stock: 5 });
  await db().doc("promos/BIG").set({ code: "BIG", type: "fixed", value: 5, active: true, minOrder: 50 });
  assert.equal((await createOrder(db(), valid({ promoCode: "BIG", expectedTotal: 24 }), opts())).code, "promo_min_order");
  const t = await createOrder(db(), valid({ expectedTotal: 10 }), opts());
  assert.equal(t.code, "total_changed");
  assert.equal(t.detail.total, 29);
});

test("a line naming an id that is not a valid document path is unknown_product, not a crash", async () => {
  const r = await createOrder(db(), valid({ lines: [{ id: "a/b", qty: 1 }] }), opts());
  assert.equal(r.code, "unknown_product");
  const r2 = await createOrder(db(), valid({ lines: [{ id: "__x__", qty: 1 }] }), opts());
  assert.equal(r2.code, "unknown_product");
});

const seedBowl = () => seedProduct("bowl", { price: 4.5, stock: 0, minQty: 5, packStep: 5, mixMatch: true, tiered: [{ qty: 10, price: 4 }], variants: [{ label: "A", price: 4.5, stock: 30 }, { label: "B", price: 4.5, stock: 30 }] });
const pickup = over => valid({ deliveryMethod: "buena_park", address: "", city: "", state: "", zip: "", ...over });

test("pack size: the server refuses a create that is not a whole pack and takes no stock", async () => {
  await seedBowl();
  const odd = await createOrder(db(), pickup({ lines: [{ id: "bowl", variant: "A", qty: 4 }, { id: "bowl", variant: "B", qty: 3 }], expectedTotal: 31.5 }), opts());
  assert.deepEqual([odd.ok, odd.code, odd.detail], [false, "pack_step", { id: "bowl", packStep: 5, qty: 7 }]);
  assert.equal(await variantStock("bowl", "A"), 30);
  assert.equal(await countDocs("orders"), 0);
  const nine = await createOrder(db(), pickup({ lines: [{ id: "bowl", variant: "A", qty: 9 }], expectedTotal: 40.5 }), opts());
  assert.equal(nine.code, "pack_step");
});

test("pack size: 5 and 10 packs are created at the pack prices", async () => {
  await seedBowl();
  const five = ok(await createOrder(db(), pickup({ lines: [{ id: "bowl", variant: "A", qty: 2 }, { id: "bowl", variant: "B", qty: 3 }], expectedTotal: 22.5 }), opts({ ip: "198.51.100.8" })));
  assert.ok(five.token);
  ok(await createOrder(db(), pickup({ lines: [{ id: "bowl", variant: "A", qty: 10 }], expectedTotal: 40 }), opts({ ip: "198.51.100.9" })));
});

test("pack size: an edit to 7 is refused and changes nothing; an edit to 10 works", async () => {
  await seedBowl();
  const r = ok(await createOrder(db(), pickup({ lines: [{ id: "bowl", variant: "A", qty: 5 }], expectedTotal: 22.5 }), opts()));
  const before = await orderByToken(r.token);
  const bad = await customerAction(db(), r.token, "edit", { lines: [{ id: "bowl", variant: "A", qty: 7 }] }, now);
  assert.equal(bad.code, "pack_step");
  assert.deepEqual(await orderByToken(r.token), before);
  const good = ok(await customerAction(db(), r.token, "edit", { lines: [{ id: "bowl", variant: "A", qty: 10 }], expectedTotal: 40 }, now));
  assert.equal(good.view.total, 40);
  assert.equal(await variantStock("bowl", "A"), 20);
});
