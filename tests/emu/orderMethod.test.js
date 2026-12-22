// Changing how an order is handed over (setMethod) through /api/admin against the emulators: money, history, mail,
// and the tracking upload.
// Resend is always a fake fetch: no real mail, no real key.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getDb, getAdminAuth } from "../../server/firebaseAdmin.js";
import { createAdminHandler } from "../../api/admin.js";
import { createOrderHandler } from "../../api/order.js";
import { createMailer } from "../../server/notices.js";
import { requireEmulators, db, clearFirestore, seedProduct, stockOf, valid, idTokenFor, orderByToken, openSite } from "./helpers.js";

const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "method-admin@example.test";
const USER_EMAIL = "method-user@example.test";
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

const events = async id => (await db().collection(`orders/${id}/events`).get()).docs.map(d => d.data())
  .filter(e => e.type === "setMethod").sort((a, b) => a.at.toMillis() - b.at.toMillis()).map(e => e.detail);
const change = (id, method, extra = {}) => act(id, "setMethod", { method, ...extra });
// An order the owner has confirmed: only those can be switched.
const paid = async over => { const o = await place(over); await act(o.id, "confirm"); settle(); return o; };

test("changing the method keeps the money and updatedAt, and mails the customer once per change", async () => {
  const o = await paid();
  const before = await orderDoc(o.id);
  assert.equal((await change(o.id, "irvine")).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, `[NOVO MARKET] How you will get order ${o.orderNum} has changed`);
  assert.ok(sent[0].text.includes("bring it to you ourselves"));
  assert.ok(!sent[0].text.includes("MAPLE"));
  const after = await orderDoc(o.id);
  for (const k of ["deliveryMethod", "shipping", "total", "subtotal", "status", "stockDeducted"]) assert.deepEqual(after[k], before[k], k);
  assert.equal(after.updatedAt.toMillis(), before.updatedAt.toMillis());
  assert.equal(after.fulfillMethod, "irvine");
  assert.equal((await recordOf(o.id, "methodChanged")).state, "sent");
  assert.equal(await stockOf("puff"), 499);
  // asking for the method it already has: refused, no mail
  assert.equal((await change(o.id, "irvine")).body.error, "same_method");
  assert.equal(sent.length, 1);
  // the next change mails again, also back to the ordered one
  assert.equal((await change(o.id, "delivery")).status, 200);
  assert.equal(sent.length, 2);
  assert.ok(sent[1].text.includes("by parcel"));
  assert.deepEqual(await events(o.id), [{ from: "delivery", to: "irvine" }, { from: "irvine", to: "delivery" }]);
});

test("unticked, switched off, or a failing mail: the change is saved all the same", async () => {
  const o = await paid();
  assert.equal((await change(o.id, "irvine", { sendMail: false })).status, 200);
  assert.equal(sent.length, 0);
  assert.equal(await recordOf(o.id, "methodChanged"), undefined);
  await admin({ action: "setMailSettings", enabled: false });
  assert.equal((await change(o.id, "buena_park")).status, 200);
  assert.equal(sent.length, 0);
  await admin({ action: "setMailSettings", enabled: true });
  answer = { ok: false, status: 500 };
  assert.equal((await change(o.id, "delivery")).status, 200);
  assert.equal((await orderDoc(o.id)).fulfillMethod, "delivery");
  assert.equal((await recordOf(o.id, "methodChanged")).state, "failed");
});

test("method-change mails to one address are capped per day", async () => {
  const o = await paid();
  for (const m of ["irvine", "delivery", "irvine", "delivery"]) assert.equal((await change(o.id, m)).status, 200);
  assert.equal(sent.length, 3);
  assert.equal((await recordOf(o.id, "methodChanged")).state, "limit");
});

test("no change before the payment is confirmed, after shipping, or without the address it needs", async () => {
  const unpaid = await place();
  assert.equal((await change(unpaid.id, "irvine")).body.error, "bad_transition");
  await customer({ action: "paid", token: unpaid.token, paymentMethod: "zelle" });
  assert.equal((await change(unpaid.id, "irvine")).body.error, "bad_transition");
  const o = await paid({ deliveryMethod: "buena_park", address: "", city: "", state: "", zip: "", expectedTotal: 20 });
  const r = await change(o.id, "delivery");
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { error: "no_address", detail: { missing: ["address", "city", "state", "zip"] } });
  const p = await place();
  await act(p.id, "confirm");
  await act(p.id, "ship", { trackingNum: "1Z999" });
  assert.equal((await change(p.id, "irvine")).body.error, "bad_transition");
  assert.equal((await change(o.id, "irvine")).body.error, "no_address");
});

test("a customer who is not the admin cannot change it", async () => {
  const o = await place();
  const r = await admin({ action: "order", orderId: o.id, orderAction: "setMethod", payload: { method: "irvine" } }, userToken);
  assert.equal(r.status, 403);
});

test("the customer's page shows both methods and keeps the shipping they paid", async () => {
  const o = await paid();
  await change(o.id, "buena_park");
  const r = await customer({ action: "get", token: o.token });
  assert.equal(r.body.view.shipping, 9);
  assert.equal(r.body.view.total, 29);
  assert.equal(r.body.view.deliveryMethod, "delivery");
  assert.equal(r.body.view.fulfillMethod, "buena_park");
});

test("a tracking upload leaves an order the owner switched to a hand-over alone", async () => {
  const o = await paid();
  await change(o.id, "irvine");
  settle();
  const r = await admin({ action: "tracking", rows: [{ orderNum: o.orderNum, trackingNum: "1Z999" }] });
  assert.deepEqual(r.body, { matched: [], skipped: [{ orderNum: o.orderNum, reason: "not_parcel" }] });
  const doc = await orderDoc(o.id);
  assert.equal(doc.status, "confirmed");
  assert.equal(doc.trackingNum, "");
  assert.equal(sent.length, 0);
});

test("a tracking upload also leaves an order that was placed as a pickup or a drop-off", async () => {
  const forms = [
    { deliveryMethod: "buena_park", address: "", city: "", state: "", zip: "", expectedTotal: 20 },
    { deliveryMethod: "irvine", gateCode: "#1", zip: "", expectedTotal: 20 },
    { deliveryMethod: "irvine_pickup", expectedTotal: 20 },
  ];
  const orders = [];
  for (const f of forms) orders.push(await paid(f));
  const rows = orders.map((o, i) => ({ orderNum: o.orderNum, trackingNum: `1Z00${i}` }));
  const r = await admin({ action: "tracking", rows });
  assert.deepEqual(r.body, { matched: [], skipped: orders.map(o => ({ orderNum: o.orderNum, reason: "not_parcel" })) });
  for (const o of orders) {
    const doc = await orderDoc(o.id);
    assert.equal(doc.status, "confirmed");
    assert.equal(doc.trackingNum, "");
  }
  assert.equal(sent.length, 0);
  // handed over, a number still has nothing to track
  await act(orders[0].id, "deliver");
  assert.equal((await admin({ action: "tracking", rows: [rows[0]] })).body.skipped[0].reason, "not_parcel");
});

test("an Irvine pickup: free, address and ZIP required, and the owner can say the shop brings it", async () => {
  for (const over of [{ zip: "" }, { address: "" }, { city: "" }]) {
    const r = await customer({ action: "create", ...valid({ deliveryMethod: "irvine_pickup", expectedTotal: 20, ...over }) });
    assert.equal(r.body.error, "bad_input", JSON.stringify(over));
  }
  const o = await paid({ deliveryMethod: "irvine_pickup", address: "1 Far Away Rd", city: "Los Angeles", zip: "90001", expectedTotal: 20 });
  const before = await orderDoc(o.id);
  assert.equal(before.shipping, 0);
  assert.equal(before.total, 20);
  assert.equal(before.customer.zip, "90001");
  assert.equal((await change(o.id, "irvine")).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, `[NOVO MARKET] We'll bring order ${o.orderNum} to you`);
  assert.ok(!sent[0].text.includes("FAR AWAY"));
  const after = await orderDoc(o.id);
  for (const k of ["deliveryMethod", "shipping", "total", "subtotal", "status", "stockDeducted"]) assert.deepEqual(after[k], before[k], k);
  const view = (await customer({ action: "get", token: o.token })).body.view;
  assert.equal(view.deliveryMethod, "irvine_pickup");
  assert.equal(view.fulfillMethod, "irvine");
  const other = await paid();
  assert.equal((await change(other.id, "irvine_pickup")).body.error, "bad_input");
});

test("a switched order is finished with the usual 'delivered' action; a switch to parcel ships with mail", async () => {
  const a = await paid();
  await change(a.id, "irvine");
  settle();
  assert.equal((await act(a.id, "deliver")).status, 200);
  assert.equal((await orderDoc(a.id)).status, "delivered");
  assert.equal(sent.length, 0);
  const b = await paid({ deliveryMethod: "irvine", gateCode: "#1", zip: "", expectedTotal: 20 });
  assert.equal((await change(b.id, "delivery")).body.error, "no_address"); // a drop-off order has no ZIP
});
