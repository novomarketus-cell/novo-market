// Owner extras through /api/admin against the emulators: private note, notice mails and records, archive,
// permanent delete, test mail. Resend is always a fake fetch: no real mail, no real key.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getDb, getAdminAuth } from "../../server/firebaseAdmin.js";
import { createAdminHandler } from "../../api/admin.js";
import { handle as orderHandle } from "../../api/order.js";
import { createMailer } from "../../server/notices.js";
import { requireEmulators, db, clearFirestore, seedProduct, valid, seedOrder, idTokenFor, orderByToken, openSite } from "./helpers.js";

const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "extras-admin@example.test";
const USER_EMAIL = "extras-user@example.test";
const FAKE_KEY = "re_test_FAKE_KEY_value";
const IP = "198.51.100.30";

let adminToken, userToken;
let sent; // what the fake Resend received
let resendAnswer; // { ok, status } or "throw"
let keyNow;
const mail = createMailer({
  getKey: () => keyNow,
  fetchImpl: async (url, init) => {
    if (resendAnswer === "throw") throw new Error(`down ${FAKE_KEY}`);
    sent.push({ url, init, body: JSON.parse(init.body) });
    return resendAnswer;
  },
});
const handler = createAdminHandler({ getDb, getAuth: getAdminAuth, mail });
const admin = (body, token = adminToken, now = Date.now()) => handler({ body, headers: token ? { authorization: `Bearer ${token}` } : {}, ip: IP, now });
const customer = body => orderHandle({ body, headers: {}, ip: IP, now: Date.now() });
const orderDoc = async id => (await db().doc(`orders/${id}`).get()).data();
const events = async id => (await db().collection(`orders/${id}/events`).get()).docs.map(d => d.data());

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
  await seedProduct("puff", { price: 20, stock: 50 });
  sent = []; resendAnswer = { ok: true, status: 200 }; keyNow = FAKE_KEY;
});

const UPDATED = 1_700_000_000_000;
const unpaid = over => seedOrder({ status: "pending_payment", paymentStatus: "unpaid", fulfillmentStatus: "none", stockDeducted: true, updatedAt: new Date(UPDATED), createdAt: new Date(UPDATED - 1000), lang: "en", orderNum: "NM-5001", email: "buyer@example.test", ...over });
const cooking = over => unpaid({ status: "confirmed", paymentStatus: "confirmed", orderNum: "NM-5002", ...over });

test("every new action needs the admin: no token 401, plain user 403", async () => {
  const id = await unpaid();
  for (const body of [{ action: "note", orderId: id, note: "x" }, { action: "notice", orderId: id, kind: "pay", method: "copy" }, { action: "archive", orderId: id, archived: false }, { action: "deleteOrder", orderId: id }, { action: "testMail" }]) {
    assert.deepEqual(await admin(body, null), { status: 401, body: { error: "unauthorized" } }, body.action);
    assert.deepEqual(await admin(body, userToken), { status: 403, body: { error: "forbidden" } }, body.action);
  }
  assert.equal(sent.length, 0);
});

test("note: saved, replaced, cleared; over 500 characters is 400; updatedAt and status stay", async () => {
  const id = await unpaid();
  assert.deepEqual(await admin({ action: "note", orderId: id, note: "  leave at the door  " }), { status: 200, body: {} });
  let o = await orderDoc(id);
  assert.equal(o.adminNote, "leave at the door");
  assert.equal(o.updatedAt.toMillis(), UPDATED);
  assert.equal(o.status, "pending_payment");
  assert.equal((await admin({ action: "note", orderId: id, note: "x".repeat(501) })).status, 400);
  assert.equal((await orderDoc(id)).adminNote, "leave at the door");
  assert.equal((await admin({ action: "note", orderId: id })).status, 400);
  assert.deepEqual(await admin({ action: "note", orderId: id, note: "" }), { status: 200, body: {} });
  o = await orderDoc(id);
  assert.ok(!("adminNote" in o));
  assert.deepEqual(await admin({ action: "note", orderId: "missing", note: "x" }), { status: 404, body: { error: "not_found" } });
});

test("notice by email: one mail to the order's own address with the server's subject, then a record without any text", async () => {
  const id = await cooking();
  const r = await admin({ action: "notice", orderId: id, kind: "ship", method: "email", body: "Hi, your order is being prepared.", to: "evil@example.test", subject: "Pwned", from: "x@example.test" });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(r.body.sent, true);
  assert.equal(typeof r.body.at, "number");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://api.resend.com/emails");
  assert.deepEqual(sent[0].body, { from: "NOVO MARKET <orders@novomarket.us>", to: ["buyer@example.test"], reply_to: "novomarketus@gmail.com", subject: "[NOVO MARKET] Shipping update for order NM-5002", text: "Hi, your order is being prepared." });
  const o = await orderDoc(id);
  assert.equal(o.notices.length, 1);
  assert.deepEqual(Object.keys(o.notices[0]).sort(), ["at", "kind", "method"]);
  assert.equal(o.notices[0].kind, "ship"); assert.equal(o.notices[0].method, "email");
  assert.equal(o.updatedAt.toMillis(), UPDATED); // the late-shipping clock must not restart
  assert.equal(o.status, "confirmed");
  const ev = (await events(id)).filter(e => e.type === "notice");
  assert.equal(ev.length, 1);
  assert.deepEqual(ev[0].detail, { kind: "ship", method: "email" });
  const stored = JSON.stringify([o.notices, ev]);
  for (const leak of ["Hi, your order", "buyer@example.test", FAKE_KEY]) assert.ok(!stored.includes(leak), `record holds ${leak}`);
});

test("notice subject follows the order's language", async () => {
  const id = await unpaid({ lang: "ko" });
  await admin({ action: "notice", orderId: id, kind: "pay", method: "email", body: "안녕하세요" });
  assert.equal(sent[0].body.subject, "[NOVO MARKET] 주문 NM-5001 입금 안내");
});

test("notice without a key: 503 email_not_configured, nothing sent, nothing recorded", async () => {
  const id = await unpaid();
  keyNow = undefined;
  assert.deepEqual(await admin({ action: "notice", orderId: id, kind: "pay", method: "email", body: "Hello" }), { status: 503, body: { error: "email_not_configured" } });
  assert.equal(sent.length, 0);
  const o = await orderDoc(id);
  assert.ok(!("notices" in o));
  assert.equal((await events(id)).filter(e => e.type === "notice").length, 0);
  assert.deepEqual(await admin({ action: "testMail" }), { status: 503, body: { error: "email_not_configured" } });
});

test("notice when Resend fails or is down: 502 email_failed, nothing recorded, no key or text in the answer", async () => {
  const id = await unpaid();
  for (const answer of [{ ok: false, status: 422 }, "throw"]) {
    resendAnswer = answer;
    const r = await admin({ action: "notice", orderId: id, kind: "pay", method: "email", body: "Secret text" });
    assert.equal(r.status, 502);
    assert.equal(r.body.error, "email_failed");
    const s = JSON.stringify(r);
    for (const leak of [FAKE_KEY, "Secret text", "buyer@example.test"]) assert.ok(!s.includes(leak), `answer holds ${leak}`);
  }
  assert.ok(!("notices" in (await orderDoc(id))));
});

test("notice refusals: no e-mail on the order, bad body, wrong status, unknown kind or method, missing order", async () => {
  const noMail = await unpaid({ email: "" });
  assert.deepEqual(await admin({ action: "notice", orderId: noMail, kind: "pay", method: "email", body: "Hi" }), { status: 409, body: { error: "no_email" } });
  const id = await unpaid();
  for (const body of ["", "   ", "x".repeat(2001), 5, undefined]) {
    const r = await admin({ action: "notice", orderId: id, kind: "pay", method: "email", body });
    assert.equal(r.status, 400, String(body).slice(0, 10));
    assert.deepEqual(r.body, { error: "bad_input", detail: { field: "body" } });
  }
  assert.deepEqual(await admin({ action: "notice", orderId: id, kind: "ship", method: "email", body: "Hi" }), { status: 409, body: { error: "bad_transition" } });
  const paid = await cooking();
  assert.deepEqual(await admin({ action: "notice", orderId: paid, kind: "pay", method: "email", body: "Hi" }), { status: 409, body: { error: "bad_transition" } });
  assert.equal((await admin({ action: "notice", orderId: id, kind: "sms", method: "email", body: "Hi" })).status, 400);
  assert.equal((await admin({ action: "notice", orderId: id, kind: "pay", method: "fax", body: "Hi" })).status, 400);
  assert.equal((await admin({ action: "notice", orderId: "missing", kind: "pay", method: "copy" })).status, 404);
  assert.equal(sent.length, 0);
});

test("notice by copy: only a record, no mail, works without a key and without an e-mail address", async () => {
  const id = await unpaid({ email: "" });
  keyNow = undefined;
  const r = await admin({ action: "notice", orderId: id, kind: "pay", method: "copy" });
  assert.equal(r.status, 200);
  assert.ok(!("sent" in r.body));
  assert.equal(typeof r.body.at, "number");
  assert.equal(sent.length, 0);
  const o = await orderDoc(id);
  assert.equal(o.notices.length, 1);
  assert.equal(o.notices[0].method, "copy");
  assert.equal(o.updatedAt.toMillis(), UPDATED);
});

test("a notice mail is capped per day across all orders (the free plan allows 100)", async () => {
  const id = await unpaid();
  const { hitRate, LIMITS } = await import("../../server/rateLimit.js");
  const now = Date.now();
  for (let i = 0; i < LIMITS.noticePerDay; i++) assert.equal(await hitRate(db(), "notice:email:day", LIMITS.noticePerDay, 86400000, now), true);
  const r = await admin({ action: "notice", orderId: id, kind: "pay", method: "email", body: "Hi" }, adminToken, now);
  assert.deepEqual(r, { status: 429, body: { error: "rate_limited" } });
  assert.equal(sent.length, 0);
});

test("test mail: always to the shop's own address, nothing in the request can change it, the sixth in a day is refused", async () => {
  for (let i = 0; i < 5; i++) assert.deepEqual(await admin({ action: "testMail", to: "evil@example.test", subject: "x" }), { status: 200, body: { sent: true } });
  assert.equal(sent.length, 5);
  for (const m of sent) { assert.deepEqual(m.body.to, ["novomarketus@gmail.com"]); assert.equal(m.body.from, "NOVO MARKET <orders@novomarket.us>"); }
  assert.deepEqual(await admin({ action: "testMail" }), { status: 429, body: { error: "rate_limited" } });
  assert.equal(sent.length, 5);
});

test("archive: delivered and cancelled orders only; restoring brings it back; nothing else about the order changes", async () => {
  const done = await unpaid({ status: "delivered", paymentStatus: "confirmed" });
  const open = await cooking();
  assert.deepEqual(await admin({ action: "archive", orderId: open, archived: true }), { status: 409, body: { error: "bad_transition" } });
  assert.deepEqual(await admin({ action: "archive", orderId: done, archived: true }), { status: 200, body: {} });
  let o = await orderDoc(done);
  assert.equal(o.archived, true);
  assert.ok(o.archivedAt);
  assert.equal(o.status, "delivered");
  assert.equal(o.updatedAt.toMillis(), UPDATED);
  assert.deepEqual(await admin({ action: "archive", orderId: done, archived: false }), { status: 200, body: {} });
  o = await orderDoc(done);
  assert.equal(o.archived, false);
  assert.equal(o.archivedAt, null);
  assert.equal((await admin({ action: "archive", orderId: done, archived: "yes" })).status, 400);
});

test("deleteOrder: an unpaid cancelled order goes with its events and code; a record without customer data stays", async () => {
  const c = await customer({ action: "create", ...valid({ name: "Delete Me", email: "gone@example.test" }) });
  const created = await orderByToken(c.body.token);
  assert.equal((await admin({ action: "order", orderId: created.id, orderAction: "cancel" })).status, 200);
  assert.ok((await events(created.id)).length >= 2);
  assert.ok((await db().doc(`orderCodes/${created.code}`).get()).exists);
  assert.deepEqual(await admin({ action: "deleteOrder", orderId: created.id }), { status: 200, body: {} });
  assert.equal((await db().doc(`orders/${created.id}`).get()).exists, false);
  assert.equal((await events(created.id)).length, 0);
  assert.equal((await db().doc(`orderCodes/${created.code}`).get()).exists, false);
  const rec = (await db().collection("deletedOrders").get()).docs.map(d => d.data());
  assert.equal(rec.length, 1);
  assert.deepEqual(Object.keys(rec[0]).sort(), ["at", "orderNum", "status"]);
  assert.equal(rec[0].orderNum, created.orderNum);
  assert.ok(!JSON.stringify(rec).includes("gone@example.test") && !JSON.stringify(rec).includes("Delete Me"));
  assert.equal((await customer({ action: "get", token: c.body.token })).status, 404);
  assert.deepEqual(await admin({ action: "deleteOrder", orderId: created.id }), { status: 404, body: { error: "not_found" } });
});

test("deleteOrder refuses everything with a payment trace or that is not cancelled", async () => {
  // not cancelled
  for (const status of ["pending_payment", "payment_submitted", "confirmed", "preparing", "shipped", "delivered"]) {
    const id = await unpaid({ status });
    assert.deepEqual(await admin({ action: "deleteOrder", orderId: id }), { status: 409, body: { error: "not_deletable" } }, status);
    assert.ok((await db().doc(`orders/${id}`).get()).exists);
  }
  // cancelled after the customer pressed "I Paid" and the owner could not find the money
  const c = await customer({ action: "create", ...valid() });
  const o = await orderByToken(c.body.token);
  await customer({ action: "paid", token: c.body.token, paymentMethod: "venmo", senderName: "SOMEONE" });
  await admin({ action: "order", orderId: o.id, orderAction: "notFound" });
  await admin({ action: "order", orderId: o.id, orderAction: "cancel" });
  assert.equal((await orderDoc(o.id)).status, "cancelled");
  assert.deepEqual(await admin({ action: "deleteOrder", orderId: o.id }), { status: 409, body: { error: "not_deletable" } });
  // cancelled after the payment was confirmed (refund needed)
  const c2 = await customer({ action: "create", ...valid() });
  const o2 = await orderByToken(c2.body.token);
  await customer({ action: "paid", token: c2.body.token, paymentMethod: "zelle", senderName: "OTHER" });
  await admin({ action: "order", orderId: o2.id, orderAction: "confirm" });
  await admin({ action: "order", orderId: o2.id, orderAction: "cancel" });
  assert.equal((await orderDoc(o2.id)).paymentStatus, "refund_needed");
  assert.deepEqual(await admin({ action: "deleteOrder", orderId: o2.id }), { status: 409, body: { error: "not_deletable" } });
  // an old order with no payment fields at all
  const legacy = await seedOrder({ status: "cancelled" });
  assert.deepEqual(await admin({ action: "deleteOrder", orderId: legacy }), { status: 409, body: { error: "not_deletable" } });
  assert.equal((await db().collection("deletedOrders").get()).size, 0);
});

test("a customer never sees adminNote, notices, archived or archivedAt in any customer answer", async () => {
  const c = await customer({ action: "create", ...valid({ expectedTotal: 29 }) });
  const stored = await orderByToken(c.body.token);
  await admin({ action: "note", orderId: stored.id, note: "NOTE-SECRET-gate-1234" });
  await admin({ action: "notice", orderId: stored.id, kind: "pay", method: "email", body: "Reminder text" });
  await admin({ action: "notice", orderId: stored.id, kind: "pay", method: "copy" });
  const bodies = [
    (await customer({ action: "get", token: c.body.token })).body,
    (await customer({ action: "paid", token: c.body.token, paymentMethod: "venmo", senderName: "Sender" })).body,
    (await customer({ action: "get", token: c.body.token })).body,
  ];
  // a second order that is archived, cancelled by its customer
  const c2 = await customer({ action: "create", ...valid({ expectedTotal: 29 }) });
  const s2 = await orderByToken(c2.body.token);
  await admin({ action: "note", orderId: s2.id, note: "NOTE-SECRET-two" });
  await customer({ action: "cancel", token: c2.body.token });
  assert.equal((await admin({ action: "archive", orderId: s2.id, archived: true })).status, 200);
  bodies.push((await customer({ action: "get", token: c2.body.token })).body);
  const text = JSON.stringify(bodies);
  assert.ok(text.includes("orderNum"), "the views were read");
  assert.ok(!/NOTE-SECRET|Reminder text|adminNote|notices|archived|archivedAt/.test(text), "an owner field reached a customer answer");
  for (const b of bodies) for (const k of ["adminNote", "notices", "archived", "archivedAt"]) assert.ok(!(k in (b.view || {})), k);
});

test("an order edited or cancelled by its customer keeps the owner's note, notices and archive flag", async () => {
  const c = await customer({ action: "create", ...valid({ expectedTotal: 29 }) });
  const stored = await orderByToken(c.body.token);
  await admin({ action: "note", orderId: stored.id, note: "keep me" });
  await admin({ action: "notice", orderId: stored.id, kind: "pay", method: "copy" });
  assert.equal((await customer({ action: "edit", token: c.body.token, lines: [{ id: "puff", qty: 2 }], expectedTotal: 49 })).status, 200);
  await customer({ action: "cancel", token: c.body.token });
  const o = await orderDoc(stored.id);
  assert.equal(o.adminNote, "keep me");
  assert.equal(o.notices.length, 1);
});

// The owner's screen showed the order as unpaid; the customer's I Paid lands before (or with) the cancel.
const openUnpaid = async name => {
  const c = await customer({ action: "create", ...valid({ name, email: `${name.replace(/\W/g, "")}@race.example.test` }) });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  return { token: c.body.token, id: (await orderByToken(c.body.token)).id };
};
const puffStock = async () => (await db().doc("products/puff").get()).data().stock;
const cancelSeenUnpaid = id => admin({ action: "order", orderId: id, orderAction: "cancel", payload: { expectStatus: "pending_payment" } });

test("cancel asked on an unpaid order is refused after I Paid: status and stock stay", async () => {
  const o = await openUnpaid("Paid First");
  assert.equal((await customer({ action: "paid", token: o.token, paymentMethod: "zelle" })).status, 200);
  const stock = await puffStock();
  const before = (await events(o.id)).length;
  assert.deepEqual(await cancelSeenUnpaid(o.id), { status: 409, body: { error: "changed_since" } });
  const doc = await orderDoc(o.id);
  assert.equal(doc.status, "payment_submitted");
  assert.equal(doc.stockDeducted, true);
  assert.equal(await puffStock(), stock);
  assert.equal((await events(o.id)).length, before);
});

test("cancel and I Paid at the same moment: a payment that was accepted is never cancelled", async () => {
  for (let i = 0; i < 6; i++) {
    const free = await puffStock();
    const o = await openUnpaid(`Race ${i}`);
    const stock = await puffStock();
    assert.ok(stock < free, "the order holds stock");
    const calls = [() => customer({ action: "paid", token: o.token, paymentMethod: "venmo" }), () => cancelSeenUnpaid(o.id)];
    if (i % 2) calls.reverse();
    const results = await Promise.all(calls.map(f => f()));
    const [paid, cancel] = i % 2 ? [results[1], results[0]] : results;
    const doc = await orderDoc(o.id);
    if (paid.status === 200) {
      assert.equal(cancel.status, 409, JSON.stringify(cancel));
      assert.equal(doc.status, "payment_submitted");
      assert.equal(doc.stockDeducted, true);
      assert.equal(await puffStock(), stock);
    } else {
      assert.equal(cancel.status, 200, JSON.stringify(paid));
      assert.equal(doc.status, "cancelled");
      assert.equal(await puffStock(), free);
    }
  }
});
