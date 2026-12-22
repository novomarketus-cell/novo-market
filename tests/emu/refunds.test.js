// The refund record through /api/admin against the emulators: once per request, capped by the total, mail, trace.
// Resend is always a fake fetch: no real mail, no real key.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getDb, getAdminAuth } from "../../server/firebaseAdmin.js";
import { createAdminHandler } from "../../api/admin.js";
import { createOrderHandler } from "../../api/order.js";
import { createMailer } from "../../server/notices.js";
import { requireEmulators, db, clearFirestore, seedProduct, stockOf, valid, idTokenFor, orderByToken, openSite } from "./helpers.js";

const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "refund-admin@example.test";
const USER_EMAIL = "refund-user@example.test";
const FAKE_KEY = "re_test_FAKE_KEY_value";
const IP = "198.51.100.40";
const DAY = 86400000;

let adminToken, userToken;
let sent; // bodies the fake Resend received
let answer; // { ok, status } | "throw" | "hang" | (body) => answer
let keyNow;
const mail = createMailer({
  getKey: () => keyNow,
  fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    const a = typeof answer === "function" ? await answer(body) : answer;
    if (a === "throw") throw new Error(`down ${FAKE_KEY} ${body.to}`);
    if (a === "hang") return new Promise(() => {}); // ignores the abort signal on purpose
    sent.push(body);
    return a;
  },
});
const handlers = mailTiming => ({
  admin: createAdminHandler({ getDb, getAuth: getAdminAuth, mail, mailTiming }),
  order: createOrderHandler({ getDb, mail, mailTiming }),
});
let h;
const admin = (body, token = adminToken, now = Date.now()) => h.admin({ body, headers: token ? { authorization: `Bearer ${token}` } : {}, ip: IP, now });
const customer = (body, now = Date.now()) => h.order({ body, headers: {}, ip: IP, now });
const act = (orderId, orderAction, payload) => admin({ action: "order", orderId, orderAction, payload });
const orderDoc = async id => (await db().doc(`orders/${id}`).get()).data();
const recordOf = async (id, type) => (await orderDoc(id)).autoMail?.[type];
const place = async over => {
  const form = valid(over);
  const r = await customer({ action: "create", ...form });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const o = await orderByToken(r.body.token);
  return { ...o, res: r, form };
};
const settle = () => { sent = []; };

before(async () => {
  requireEmulators();
  const auth = getAdminAuth();
  for (const email of [ADMIN_EMAIL, USER_EMAIL]) {
    try { await auth.deleteUser((await auth.getUserByEmail(email)).uid); } catch { /* not there yet */ }
  }
  const a = await auth.createUser({ email: ADMIN_EMAIL, password: PASSWORD });
  await auth.setCustomUserClaims(a.uid, { admin: true });
  await auth.createUser({ email: USER_EMAIL, password: PASSWORD });
  adminToken = await idTokenFor(ADMIN_EMAIL, PASSWORD);
  userToken = await idTokenFor(USER_EMAIL, PASSWORD);
});
beforeEach(async () => {
  await clearFirestore();
  await openSite(); // the pre-launch lock has its own tests; the last one here runs it closed
  await seedProduct("puff", { nameKo: "퍼프", nameEn: "Puff", price: 20, stock: 500 });
  sent = []; answer = { ok: true, status: 200 }; keyNow = FAKE_KEY;
  h = handlers();
});

const paid = async over => { const o = await place(over); await act(o.id, "confirm"); settle(); return o; };
let n = 0;
const rid = () => `req-refund-${String(++n).padStart(10, "0")}`;
const refund = (o, over = {}) => admin({ action: "refund", orderId: o.id, requestId: rid(), amount: 9, method: "zelle", reason: "shipping", ...over });
const events = async id => (await db().collection(`orders/${id}/events`).get()).docs.map(d => d.data()).filter(e => e.type.startsWith("refund")).map(e => [e.type, e.detail.amount]);

test("a refund is recorded and mailed once, even when sent twice at once; money, stock and status stay", async () => {
  const o = await paid();
  const before = await orderDoc(o.id);
  const requestId = rid();
  const [a, b] = await Promise.all([refund(o, { requestId }), refund(o, { requestId })]);
  assert.deepEqual([a.status, b.status], [200, 200], JSON.stringify([a.body, b.body]));
  assert.equal(a.body.refundId, requestId);
  const after = await orderDoc(o.id);
  assert.equal(after.refunds.length, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, `[NOVO MARKET] Refund for order ${o.orderNum}`);
  assert.ok(sent[0].text.includes("Amount: $9.00"));
  for (const k of ["subtotal", "shipping", "total", "status", "stockDeducted", "paymentStatus"]) assert.deepEqual(after[k], before[k], k);
  assert.equal(after.updatedAt.toMillis(), before.updatedAt.toMillis());
  assert.equal(await stockOf("puff"), 499);
  assert.deepEqual(await events(o.id), [["refund", 9]]);
  assert.equal(after.autoMail[`refund_${requestId}`].state, "sent");
});

test("two refunds racing cannot pass the total; the customer sees only amount, method and time", async () => {
  const o = await paid();
  const results = await Promise.all([refund(o, { amount: 20, reason: "other", note: "private words" }), refund(o, { amount: 20 })]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal(results.find(r => r.status === 409).body.error, "over_total");
  const view = (await customer({ action: "get", token: o.token })).body.view;
  assert.equal(view.refunds.length, 1);
  assert.deepEqual(Object.keys(view.refunds[0]).sort(), ["amount", "at", "method"]);
  assert.ok(!JSON.stringify(view).includes("private words"));
});

test("cancelling a record keeps the trace, sends nothing, and the order can still not be deleted", async () => {
  const o = await paid();
  const { refundId } = (await refund(o)).body;
  settle();
  assert.equal((await admin({ action: "refundCancel", orderId: o.id, refundId })).status, 200);
  assert.equal((await admin({ action: "refundCancel", orderId: o.id, refundId })).status, 200);
  assert.equal(sent.length, 0);
  const doc = await orderDoc(o.id);
  assert.ok(doc.refunds[0].canceledAt);
  assert.deepEqual((await events(o.id)).sort(), [["refund", 9], ["refundCancel", 9]]);
  await act(o.id, "cancel");
  assert.equal((await admin({ action: "deleteOrder", orderId: o.id })).body.error, "not_deletable");
  assert.equal((await admin({ action: "archive", orderId: o.id, archived: true })).status, 200);
  // a cancelled order that was paid can still get a refund on record
  assert.equal((await refund(o, { amount: 29, reason: "cancel" })).status, 200);
});

test("not before the payment is confirmed, and not for anyone but the admin", async () => {
  const o = await place();
  assert.equal((await refund(o)).body.error, "not_paid");
  await customer({ action: "paid", token: o.token, paymentMethod: "zelle" });
  assert.equal((await refund(o)).body.error, "not_paid");
  const r = await admin({ action: "refund", orderId: o.id, requestId: rid(), amount: 1, method: "zelle", reason: "shipping" }, userToken);
  assert.equal(r.status, 403);
});

test("unticked, switched off, or a failing mail: the record is kept; it can be sent later by hand", async () => {
  const o = await paid();
  const one = (await refund(o, { amount: 1, sendMail: false })).body.refundId;
  assert.equal(sent.length, 0);
  await admin({ action: "setMailSettings", enabled: false });
  await refund(o, { amount: 1 });
  assert.equal(sent.length, 0);
  await admin({ action: "setMailSettings", enabled: true });
  answer = { ok: false, status: 500 };
  const bad = (await refund(o, { amount: 1 })).body.refundId;
  assert.equal((await orderDoc(o.id)).refunds.length, 3);
  assert.equal((await orderDoc(o.id)).autoMail[`refund_${bad}`].state, "failed");
  answer = { ok: true, status: 200 }; sent = [];
  assert.equal((await admin({ action: "resendMail", orderId: o.id, type: "refund", refundId: one })).status, 200);
  assert.equal((await admin({ action: "resendMail", orderId: o.id, type: "refund", refundId: one })).body.error, "already_sent");
  assert.equal(sent.length, 1);
});

test("the preview is the words that will be sent, and writes nothing", async () => {
  const o = await paid();
  const r = await admin({ action: "refundPreview", orderId: o.id, amount: 3, method: "venmo", reason: "other", note: "broken jar" });
  assert.equal(r.status, 200);
  assert.ok(r.body.text.includes("Reason: broken jar"));
  assert.equal(sent.length, 0);
  assert.equal((await orderDoc(o.id)).refunds, undefined);
  await refund(o, { amount: 3, method: "venmo", reason: "other", note: "broken jar" });
  assert.equal(sent[0].subject, r.body.subject);
  assert.equal(sent[0].text, r.body.text);
});
