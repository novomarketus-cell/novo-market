// The PDFs on the order and receipt mails, their stored copies, and the owner's download, against the emulators.
// Resend is always a fake fetch: no real mail, no real key.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getDb, getAdminAuth } from "../../server/firebaseAdmin.js";
import { createAdminHandler } from "../../api/admin.js";
import { createOrderHandler } from "../../api/order.js";
import { createMailer } from "../../server/notices.js";
import { MAX_PDFS } from "../../server/orderFiles.js";
import { requireEmulators, db, clearFirestore, seedProduct, valid, seedOrder, idTokenFor, orderByToken, openSite } from "./helpers.js";

const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "orderpdf-admin@example.test";
const USER_EMAIL = "orderpdf-user@example.test";
const IP = "198.51.100.41";

let adminToken, userToken, sent, answer;
const mail = createMailer({
  getKey: () => "re_test_FAKE_KEY_value",
  fetchImpl: async (url, init) => { sent.push(JSON.parse(init.body)); return answer; },
});
const handlers = mailTiming => ({
  admin: createAdminHandler({ getDb, getAuth: getAdminAuth, mail, mailTiming }),
  order: createOrderHandler({ getDb, mail, mailTiming }),
});
let h;
const admin = (body, token = adminToken) => h.admin({ body, headers: token ? { authorization: `Bearer ${token}` } : {}, ip: IP, now: Date.now() });
const customer = body => h.order({ body, headers: {}, ip: IP, now: Date.now() });
const orderDoc = async id => (await db().doc(`orders/${id}`).get()).data();
const files = async id => (await db().collection(`orders/${id}/files`).get()).docs.map(d => d.data()).sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis());
const pdfOf = (id, kind, fresh) => admin({ action: "orderPdf", orderId: id, kind, fresh });
const place = async over => {
  const r = await customer({ action: "create", ...valid(over) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { ...(await orderByToken(r.body.token)), res: r };
};
const paidOrder = over => seedOrder({ status: "confirmed", paymentStatus: "confirmed", stockDeducted: true, createdAt: new Date(1_700_000_000_000), ...over });
const attached = m => Buffer.from(m.attachments[0].content, "base64");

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
  await openSite();
  await seedProduct("puff", { nameKo: "퍼프", nameEn: "Puff", price: 20, stock: 500 });
  sent = []; answer = { ok: true, status: 200 };
  h = handlers();
});

test("the order mail carries a PDF and the same bytes are kept; the customer's answer has nothing new", async () => {
  const o = await place({ lang: "ko" });
  assert.equal(sent[0].attachments.length, 1);
  assert.equal(sent[0].attachments[0].filename, `NOVO-MARKET-order-${o.orderNum}.pdf`);
  assert.equal(attached(sent[0]).subarray(0, 5).toString(), "%PDF-");
  const [f, ...more] = await files(o.id);
  assert.equal(more.length, 0);
  assert.equal(f.kind, "order");
  assert.ok(f.sentAt);
  assert.ok(f.data.equals(attached(sent[0])));
  assert.deepEqual(Object.keys(o.res.body).sort(), ["token", "view"]);
  const view = (await customer({ action: "get", token: o.res.body.token })).body.view;
  assert.ok(!JSON.stringify(view).match(/pdf|files/i));
});

test("confirm sends and keeps the receipt; sending again adds a new copy; shipping mail has none", async () => {
  const id = await paidOrder({ status: "payment_submitted" });
  await admin({ action: "order", orderId: id, orderAction: "confirm" });
  const [first] = await files(id);
  assert.equal(first.kind, "receipt");
  await admin({ action: "order", orderId: id, orderAction: "ship", payload: { trackingNum: "1Z1" } });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].attachments, undefined);
  await db().doc(`orders/${id}`).update({ "autoMail.receipt": null });
  assert.equal((await admin({ action: "resendMail", orderId: id, type: "receipt" })).status, 200);
  const two = await files(id);
  assert.equal(two.length, 2);
  assert.ok(two[0].data.equals(first.data), "the first copy is not overwritten");
});

test("a mail the service refused keeps no copy", async () => {
  answer = { ok: false, status: 422 };
  const o = await place();
  assert.equal((await files(o.id)).length, 0);
});

test("PDF cannot be made, hangs, or cannot be stored: the mail still goes and the order is as usual", async () => {
  const cases = [
    { make: () => { throw new Error("no font"); } },
    { make: () => new Promise(() => {}), timeoutMs: 100 },
    { save: () => { throw new Error("firestore down"); } },
    { save: () => new Promise(() => {}), timeoutMs: 100 },
  ];
  for (const [i, pdf] of cases.entries()) {
    h = handlers({ pdf });
    sent = [];
    const started = Date.now();
    const o = await place({ email: `case${i}@example.test` });
    assert.ok(Date.now() - started < 5000, `case ${i} took too long`);
    assert.equal(o.status, "pending_payment");
    assert.equal(sent.length, 1, `case ${i}`);
    assert.equal(!!sent[0].attachments, !!pdf.save, `case ${i}`);
    assert.equal((await orderDoc(o.id)).autoMail.order.state, "sent");
    assert.equal((await files(o.id)).length, 0);
  }
});

test("the owner's download: admin only, the sent copy first, new ones only when the order allows", async () => {
  const o = await place();
  for (const [token, status] of [[null, 401], [userToken, 403]]) {
    const r = await admin({ action: "orderPdf", orderId: o.id, kind: "order" }, token);
    assert.equal(r.status, status);
    assert.equal(r.body.data, undefined);
  }
  const kept = (await pdfOf(o.id, "order")).body;
  assert.equal(kept.filename, `NOVO-MARKET-order-${o.orderNum}.pdf`);
  assert.ok(kept.sentAt);
  assert.ok(Buffer.from(kept.data, "base64").equals(attached(sent[0])));
  assert.equal((await files(o.id)).length, 1, "reading stores nothing");

  const fresh = (await pdfOf(o.id, "order", true)).body;
  assert.equal(fresh.sentAt, null);
  assert.equal((await files(o.id)).length, 2);
  assert.equal((await pdfOf(o.id, "order")).body.data, kept.data, "still the one that was sent");

  assert.equal((await pdfOf(o.id, "receipt")).status, 409, "not paid: no receipt");
  assert.equal((await pdfOf(o.id, "label")).status, 400);
  assert.equal((await pdfOf("nope", "order")).status, 404);

  await db().doc(`orders/${o.id}`).update({ status: "confirmed", paymentStatus: "confirmed" });
  assert.equal((await pdfOf(o.id, "order", true)).status, 409);
  assert.equal((await pdfOf(o.id, "order")).status, 200, "the sent one stays readable");
  const receipt = (await pdfOf(o.id, "receipt")).body;
  assert.equal(receipt.sentAt, null);
  assert.equal((await pdfOf(o.id, "receipt")).body.data, receipt.data, "made once, then read");
});

test("copies made on request are capped per order", async () => {
  const id = await paidOrder();
  const batch = db().batch();
  for (let i = 0; i < MAX_PDFS; i += 1) batch.set(db().collection(`orders/${id}/files`).doc(), { kind: "order", createdAt: new Date(i), sentAt: null, data: Buffer.from("x") });
  await batch.commit();
  assert.equal((await pdfOf(id, "receipt", true)).body.error, "pdf_limit");
});

test("deleting an order for good removes its PDFs", async () => {
  const o = await place();
  await admin({ action: "order", orderId: o.id, orderAction: "cancel" });
  assert.equal((await files(o.id)).length, 1);
  assert.equal((await admin({ action: "deleteOrder", orderId: o.id })).status, 200);
  assert.equal((await files(o.id)).length, 0);
});

test("the receipt is made with the day the payment was confirmed, mailed and downloaded alike; none for an old order", async () => {
  const seen = [];
  h = handlers({ pdf: { make: async (kind, order) => { seen.push(order.confirmedAt); return Buffer.from("%PDF-test"); } } });
  const id = await paidOrder({ status: "payment_submitted" });
  const before = Date.now();
  await admin({ action: "order", orderId: id, orderAction: "confirm" });
  assert.ok(seen[0] >= before && seen[0] <= Date.now(), String(seen[0]));
  const old = await paidOrder();
  assert.equal((await admin({ action: "resendMail", orderId: old, type: "receipt" })).status, 200);
  assert.equal(seen[1], undefined);
});
