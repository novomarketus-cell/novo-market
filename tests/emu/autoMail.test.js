// The automatic customer mails through /api/order and /api/admin against the emulators.
// Resend is always a fake fetch: no real mail, no real key.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getDb, getAdminAuth } from "../../server/firebaseAdmin.js";
import { createAdminHandler } from "../../api/admin.js";
import { createOrderHandler } from "../../api/order.js";
import { createMailer } from "../../server/notices.js";
import { hitRate, LIMITS } from "../../server/rateLimit.js";
import { AUTO_TIMEOUT_MS, BATCH_BUDGET_MS } from "../../server/autoMail.js";
import { requireEmulators, db, clearFirestore, seedProduct, stockOf, valid, seedOrder, idTokenFor, orderByToken, countDocs, openSite } from "./helpers.js";

const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "automail-admin@example.test";
const USER_EMAIL = "automail-user@example.test";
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

const UPDATED = 1_700_000_000_000;
const paidOrder = over => seedOrder({ status: "confirmed", paymentStatus: "confirmed", fulfillmentStatus: "none", stockDeducted: true, updatedAt: new Date(UPDATED), createdAt: new Date(UPDATED - 1000), email: "buyer@example.test", lang: "en", ...over });

test("placing an order sends one order mail after the order is saved; the answer is unchanged", async () => {
  let savedBeforeSending = false;
  answer = async () => { savedBeforeSending = (await countDocs("orders")) === 1; return { ok: true, status: 200 }; };
  const o = await place({ name: "Zz Freename", igHandle: "zz_ig", address: "9 ZZSTREET RD", email: "pay@example.test" });
  assert.equal(savedBeforeSending, true);
  assert.deepEqual(Object.keys(o.res.body).sort(), ["token", "view"]);
  assert.ok(!("autoMail" in o.res.body.view));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["pay@example.test"]);
  assert.equal(sent[0].subject, `[NOVO MARKET] We got your order ${o.orderNum}`);
  assert.ok(sent[0].text.includes(`https://www.novomarket.us/o/${o.res.body.token}`));
  assert.ok(sent[0].text.includes("Puff × 1"));
  for (const word of ["ZZ FREENAME", "Zz Freename", "zz_ig", "ZZSTREET"]) assert.ok(!sent[0].text.includes(word), word);
  const rec = (await orderDoc(o.id)).autoMail.order;
  assert.deepEqual(Object.keys(rec).sort(), ["at", "state"]);
  assert.equal(rec.state, "sent");
  // a retry of the same request gets the same order and no second mail
  const again = await customer({ action: "create", ...o.form });
  assert.equal(again.body.token, o.res.body.token);
  assert.equal(sent.length, 1);
});

test("mail refused, broken, hanging or misbehaving: the order is still created and the failure is recorded", async () => {
  h = handlers({ timeoutMs: 150 });
  const cases = [["refused", { ok: false, status: 422 }, "http_422"], ["throws", "throw", "no_answer"], ["hangs", "hang", "timeout"]];
  for (const [name, a, reason] of cases) {
    answer = a;
    const started = Date.now();
    const o = await place({ email: `${name}@example.test` });
    assert.ok(Date.now() - started < 5000, `${name} took too long`);
    assert.equal(o.status, "pending_payment");
    assert.ok(o.res.body.view);
    const rec = await recordOf(o.id, "order");
    assert.equal(rec.state, "failed", name);
    assert.equal(rec.reason, reason, name);
    const stored = JSON.stringify(rec);
    for (const leak of [FAKE_KEY, "@example.test"]) assert.ok(!stored.includes(leak), stored);
  }
  // a mailer that blows up on every call
  const broken = createOrderHandler({ getDb, mail: { ready: () => { throw new Error("boom"); }, send: () => { throw new Error("boom"); } } });
  const r = await broken({ body: { action: "create", ...valid() }, headers: {}, ip: IP, now: Date.now() });
  assert.equal(r.status, 200);
  assert.equal(await countDocs("orders"), 4);
});

test("no API key: orders and confirms work, the record says not_configured", async () => {
  keyNow = undefined;
  const o = await place();
  assert.equal((await recordOf(o.id, "order")).reason, "not_configured");
  assert.equal((await act(o.id, "confirm")).status, 200);
  assert.equal((await recordOf(o.id, "receipt")).state, "failed");
  assert.equal(sent.length, 0);
});

test("a failing mail never changes what confirm, ship or the tracking CSV answer", async () => {
  answer = "throw";
  const a = await paidOrder({ status: "payment_submitted", orderNum: "NM-7001" });
  assert.deepEqual(await act(a, "confirm"), { status: 200, body: {} });
  assert.equal((await orderDoc(a)).status, "confirmed");
  assert.equal((await recordOf(a, "receipt")).state, "failed");
  assert.deepEqual(await act(a, "ship", { trackingNum: "1Z999" }), { status: 200, body: {} });
  assert.equal((await orderDoc(a)).status, "shipped");
  assert.equal((await recordOf(a, "shipped")).state, "failed");
  const b = await paidOrder({ orderNum: "NM-7002" });
  assert.deepEqual(await admin({ action: "tracking", rows: [{ orderNum: "NM-7002", trackingNum: "1Z888" }] }), { status: 200, body: { matched: [{ orderNum: "NM-7002", kind: "shipped" }], skipped: [] } });
  assert.equal((await orderDoc(b)).status, "shipped");
  assert.equal((await recordOf(b, "shipped")).state, "failed");
});

test("confirm sends the receipt once; reviving a cancelled order sends it if none went out; the order's clock and money stay", async () => {
  const id = await paidOrder({ status: "payment_submitted" });
  const before = await stockOf("puff");
  await act(id, "confirm");
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /Payment received/);
  const after = await orderDoc(id);
  assert.equal(after.total, 29);
  assert.equal(await stockOf("puff"), before);
  await act(id, "cancel");
  await act(id, "revive");
  assert.equal(sent.length, 1, "no second receipt");
  const other = await paidOrder({ status: "cancelled", stockDeducted: false, paymentStatus: "unpaid" });
  await act(other, "revive");
  assert.equal(sent.length, 2);
  assert.equal((await recordOf(other, "receipt")).state, "sent");
});

test("writing the mail record leaves updatedAt alone", async () => {
  const id = await paidOrder();
  assert.equal((await admin({ action: "resendMail", orderId: id, type: "receipt" })).status, 200);
  const o = await orderDoc(id);
  assert.equal(o.updatedAt.toMillis(), UPDATED);
  assert.equal(o.status, "confirmed");
});

test("a refused admin action sends nothing", async () => {
  const id = await paidOrder({ status: "pending_payment" });
  assert.equal((await act(id, "ship", { trackingNum: "1Z1" })).status, 409);
  assert.equal(sent.length, 0);
});

test("shipping mail: with a tracking number on a parcel only; typing the number alone never sends", async () => {
  const noNumber = await paidOrder();
  await act(noNumber, "ship");
  assert.equal(sent.length, 0);
  await act(noNumber, "setTracking", { trackingNum: "1Z111" });
  assert.equal(sent.length, 0, "typing is saved while the number is half typed");
  assert.equal((await admin({ action: "resendMail", orderId: noNumber, type: "shipped" })).status, 200);
  assert.equal(sent.length, 1);

  const typedBefore = await paidOrder({ trackingNum: "1Z222" });
  await act(typedBefore, "ship");
  assert.equal(sent.length, 2);
  assert.ok(sent[1].text.includes("1Z222"));
  assert.equal((await recordOf(typedBefore, "shipped")).state, "sent");

  for (const deliveryMethod of ["buena_park", "irvine"]) {
    const id = await paidOrder({ deliveryMethod });
    await act(id, "ship", { trackingNum: "1Z333" });
    assert.equal((await orderDoc(id)).autoMail, undefined, deliveryMethod);
  }
  assert.equal(sent.length, 2);
});

test("tracking CSV: mails for newly shipped and newly numbered orders, one after another, never twice", async () => {
  let running = 0, most = 0;
  answer = async () => { running += 1; most = Math.max(most, running); await new Promise(r => setTimeout(r, 20)); running -= 1; return { ok: true, status: 200 }; };
  const ids = [
    await paidOrder({ orderNum: "NM-1" }),
    await paidOrder({ orderNum: "NM-2", status: "shipped" }),
    await paidOrder({ orderNum: "NM-3", deliveryMethod: "buena_park" }),
    await paidOrder({ orderNum: "NM-4" }),
  ];
  const rows = [1, 2, 3, 4].map(n => ({ orderNum: `NM-${n}`, trackingNum: `1Z00${n}` }));
  const r = await admin({ action: "tracking", rows });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body).sort(), ["matched", "skipped"]);
  assert.deepEqual(Object.keys(r.body.matched[0]).sort(), ["kind", "orderNum"]);
  assert.equal(sent.length, 3);
  assert.equal(most, 1, "not in parallel");
  assert.equal(await recordOf(ids[2], "shipped"), undefined);
  await admin({ action: "tracking", rows });
  assert.equal(sent.length, 3, "unchanged rows send nothing");
  await admin({ action: "tracking", rows: [{ orderNum: "NM-1", trackingNum: "1Z009" }] });
  assert.equal(sent.length, 3, "already sent: a corrected number is not mailed again");
});

test("tracking CSV over the time budget: the rest is not sent and is recorded as failed for lack of time", async () => {
  h = handlers({ budgetMs: 100 });
  answer = async () => { await new Promise(r => setTimeout(r, 150)); return { ok: true, status: 200 }; };
  const ids = [];
  for (const n of [1, 2, 3]) ids.push(await paidOrder({ orderNum: `NM-${n}` }));
  const r = await admin({ action: "tracking", rows: [1, 2, 3].map(n => ({ orderNum: `NM-${n}`, trackingNum: `1Z00${n}` })) });
  assert.equal(r.body.matched.length, 3);
  assert.equal(sent.length, 1);
  const recs = await Promise.all(ids.map(id => recordOf(id, "shipped")));
  assert.deepEqual(recs.map(x => x.state), ["sent", "failed", "failed"]);
  assert.deepEqual(recs.slice(1).map(x => x.reason), ["time", "time"]);
  assert.equal(AUTO_TIMEOUT_MS, 4000);
  assert.equal(BATCH_BUDGET_MS, 6000);
});

test("two requests at once send one mail; a fresh 'sending' blocks, a stale one can be sent again", async () => {
  const id = await paidOrder();
  answer = async () => { await new Promise(r => setTimeout(r, 50)); return { ok: true, status: 200 }; };
  const both = await Promise.all([1, 2].map(() => admin({ action: "resendMail", orderId: id, type: "receipt" })));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  assert.equal(sent.length, 1);
  const busy = await paidOrder({ autoMail: { receipt: { state: "sending", at: Date.now() } } });
  assert.deepEqual(await admin({ action: "resendMail", orderId: busy, type: "receipt" }), { status: 409, body: { error: "in_progress" } });
  const stale = await paidOrder({ autoMail: { receipt: { state: "sending", at: Date.now() - 130000 } } });
  assert.equal((await admin({ action: "resendMail", orderId: stale, type: "receipt" })).status, 200);
  assert.equal(sent.length, 2);
});

test("send again: only when it fits the order, never twice, and the failure reason comes back", async () => {
  const id = await paidOrder({ autoMail: { receipt: { state: "failed", at: 1 } } });
  assert.deepEqual(await admin({ action: "resendMail", orderId: id, type: "order" }), { status: 409, body: { error: "bad_transition" } });
  assert.deepEqual(await admin({ action: "resendMail", orderId: id, type: "shipped" }), { status: 409, body: { error: "bad_transition" } });
  assert.equal((await admin({ action: "resendMail", orderId: id, type: "x" })).status, 400);
  assert.equal((await admin({ action: "resendMail", orderId: "missing", type: "receipt" })).status, 404);
  answer = { ok: false, status: 500 };
  const failed = await admin({ action: "resendMail", orderId: id, type: "receipt" });
  assert.equal(failed.status, 502);
  assert.equal(failed.body.error, "email_failed");
  assert.equal((await recordOf(id, "receipt")).reason, "http_500");
  answer = { ok: true, status: 200 };
  const ok = await admin({ action: "resendMail", orderId: id, type: "receipt", to: "evil@example.test" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.sent, true);
  assert.deepEqual(sent.at(-1).to, ["buyer@example.test"]);
  assert.deepEqual(await admin({ action: "resendMail", orderId: id, type: "receipt" }), { status: 409, body: { error: "already_sent" } });
  const noMail = await paidOrder({ email: "" });
  assert.deepEqual(await admin({ action: "resendMail", orderId: noMail, type: "receipt" }), { status: 409, body: { error: "no_email" } });
});

test("an order without an e-mail address gets no mail and no record", async () => {
  const id = await paidOrder({ status: "payment_submitted", email: "" });
  assert.equal((await act(id, "confirm")).status, 200);
  assert.equal((await orderDoc(id)).autoMail, undefined);
});

test("order mails to one address: three a day, then 'limit' (the order is still made)", async () => {
  const states = [];
  for (let i = 0; i < 4; i++) {
    const o = await place({ email: "often@example.test", phone: "(714) 555-7777" });
    states.push((await recordOf(o.id, "order")).state);
    assert.equal((await act(o.id, "cancel")).status, 200);
  }
  assert.deepEqual(states, ["sent", "sent", "sent", "limit"]);
  assert.equal(sent.length, 3);
  const keys = (await db().collection("rateLimits").get()).docs.map(d => d.id);
  assert.ok(keys.every(k => /^[0-9a-f]{64}$/.test(k)), "addresses are only stored hashed");
});

test("order mails stop at 60 a day and leave room for receipts and shipping mails", async () => {
  const now = Date.now();
  assert.equal(LIMITS.orderMailPerDay, 60);
  for (let i = 0; i < LIMITS.orderMailPerDay; i++) await hitRate(db(), "mail:order:day", LIMITS.orderMailPerDay, DAY, now);
  const o = await place();
  assert.equal((await recordOf(o.id, "order")).state, "limit");
  assert.equal(sent.length, 0);
  await act(o.id, "confirm");
  assert.equal((await recordOf(o.id, "receipt")).state, "sent");
  // the owner's "send again" is not held back by the order-mail caps
  assert.equal((await recordOf(o.id, "order")).state, "limit");
  const p = await place();
  assert.equal((await admin({ action: "resendMail", orderId: p.id, type: "order" })).status, 200);
});

test("all mails together stop at 95 a day: automatic, send again, notices and the test mail", async () => {
  const now = Date.now();
  assert.equal(LIMITS.mailPerDay, 95);
  assert.equal(LIMITS.noticePerDay, 80);
  for (let i = 0; i < LIMITS.mailPerDay - 1; i++) await hitRate(db(), "mail:all:day", LIMITS.mailPerDay, DAY, now);
  const o = await place(); // the 95th
  assert.equal((await recordOf(o.id, "order")).state, "sent");
  assert.equal((await act(o.id, "confirm")).status, 200);
  assert.equal((await recordOf(o.id, "receipt")).state, "limit");
  assert.deepEqual(await admin({ action: "resendMail", orderId: o.id, type: "receipt" }), { status: 429, body: { error: "rate_limited" } });
  assert.deepEqual(await admin({ action: "notice", orderId: o.id, kind: "ship", method: "email", body: "Hi" }), { status: 429, body: { error: "rate_limited" } });
  assert.deepEqual(await admin({ action: "testMail" }), { status: 429, body: { error: "rate_limited" } });
  assert.equal(sent.length, 1);
});

test("notices and the test mail count towards the day's total", async () => {
  const id = await paidOrder();
  await admin({ action: "notice", orderId: id, kind: "ship", method: "email", body: "Hi" });
  await admin({ action: "testMail" });
  const now = Date.now();
  let room = 0;
  while (await hitRate(db(), "mail:all:day", LIMITS.mailPerDay, DAY, now)) room += 1;
  assert.equal(room, LIMITS.mailPerDay - 2);
});

test("switched off: nothing is sent or recorded, but the owner can still send by hand", async () => {
  assert.deepEqual(await admin({ action: "mailSettings" }), { status: 200, body: { enabled: true, ready: true } });
  assert.deepEqual(await admin({ action: "setMailSettings", enabled: false }), { status: 200, body: { enabled: false } });
  assert.equal((await admin({ action: "setMailSettings", enabled: "no" })).status, 400);
  assert.equal((await admin({ action: "mailSettings" })).body.enabled, false);
  const o = await place();
  await act(o.id, "confirm");
  await admin({ action: "tracking", rows: [{ orderNum: o.orderNum, trackingNum: "1Z5" }] });
  assert.equal(sent.length, 0);
  assert.equal((await orderDoc(o.id)).autoMail, undefined);
  assert.equal((await admin({ action: "resendMail", orderId: o.id, type: "shipped" })).status, 200);
  assert.equal(sent.length, 1);
  settle();
  await admin({ action: "setMailSettings", enabled: true });
  await place();
  assert.equal(sent.length, 1);
});

test("preview: the words for each type and language, nothing is sent", async () => {
  for (const type of ["order", "receipt", "shipped", "notFound"]) for (const lang of ["ko", "en"]) {
    const r = await admin({ action: "mailPreview", type, lang });
    assert.equal(r.status, 200);
    assert.ok(r.body.subject.includes("NM-0000") && r.body.text.length > 40);
  }
  assert.ok((await admin({ action: "mailPreview", type: "receipt", lang: "ko", method: "buena_park" })).body.text.includes("Oslo Circle"));
  for (const bad of [{ type: "x", lang: "ko" }, { type: "order", lang: "fr" }, { type: "order", lang: "ko", method: "drone" }])
    assert.equal((await admin({ action: "mailPreview", ...bad })).status, 400);
  assert.equal(sent.length, 0);
});

test("the new admin actions need the admin", async () => {
  const id = await paidOrder();
  for (const body of [{ action: "mailSettings" }, { action: "setMailSettings", enabled: false }, { action: "mailPreview", type: "order", lang: "ko" }, { action: "resendMail", orderId: id, type: "receipt" }]) {
    assert.deepEqual(await admin(body, null), { status: 401, body: { error: "unauthorized" } }, body.action);
    assert.deepEqual(await admin(body, userToken), { status: 403, body: { error: "forbidden" } }, body.action);
  }
  assert.equal(sent.length, 0);
});

test("a customer never sees autoMail in any answer", async () => {
  const o = await place();
  await act(o.id, "notFound");
  const bodies = [o.res.body, (await customer({ action: "get", token: o.res.body.token })).body,
    (await customer({ action: "paid", token: o.res.body.token, paymentMethod: "venmo" })).body];
  assert.ok((await orderDoc(o.id)).autoMail.order);
  assert.ok(!/autoMail|notFoundAt/.test(JSON.stringify(bodies)));
});

test("closed shop: a customer is stopped at the lock and gets no mail; the admin's test order gets the order mail", async () => {
  await openSite(false);
  for (const headers of [{}, { authorization: `Bearer ${userToken}` }]) {
    const r = await h.order({ body: { action: "create", ...valid() }, headers, ip: IP, now: Date.now() });
    assert.deepEqual(r, { status: 403, body: { error: "site_closed" } });
  }
  assert.equal(sent.length, 0);
  assert.equal(await countDocs("orders"), 0);
  assert.equal(await countDocs("rateLimits"), 0);

  const form = valid();
  const r = await h.order({ body: { action: "create", ...form }, headers: { authorization: `Bearer ${adminToken}` }, ip: IP, now: Date.now() });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, [form.email.toLowerCase()]);
  const o = await orderByToken(r.body.token);
  assert.equal((await recordOf(o.id, "order")).state, "sent");
});

const claimed = over => paidOrder({ status: "payment_submitted", paymentStatus: "submitted", paymentMethod: "zelle", ...over });
const notFound = (id, payload) => act(id, "notFound", payload);

test("notFound mails the customer once; two taps and a retry send no second one; the next notFound mails again", async () => {
  answer = async () => { await new Promise(r => setTimeout(r, 50)); return { ok: true, status: 200 }; };
  const id = await claimed();
  const stock = await stockOf("puff");
  const both = await Promise.all([notFound(id), notFound(id)]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  assert.equal((await notFound(id)).status, 409);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["buyer@example.test"]);
  assert.match(sent[0].subject, /Checking your payment/);
  assert.ok(sent[0].text.includes("$29.00"));
  const first = await orderDoc(id);
  assert.equal(first.status, "pending_payment");
  assert.equal(first.autoMail.notFound.state, "sent");
  assert.equal(first.autoMail.notFound.for, first.notFoundAt);
  assert.equal(await stockOf("puff"), stock);
  assert.deepEqual(await admin({ action: "resendMail", orderId: id, type: "notFound" }), { status: 409, body: { error: "already_sent" } });
  assert.equal(sent.length, 1);

  assert.equal((await customer({ action: "paid", token: first.token, paymentMethod: "venmo" })).status, 200);
  assert.equal((await notFound(id)).status, 200);
  assert.equal(sent.length, 2);
  assert.ok((await orderDoc(id)).notFoundAt > first.notFoundAt);
});

test("notFound with the mail box unticked sends nothing; the owner can still send it by hand", async () => {
  const id = await claimed();
  assert.equal((await notFound(id, { sendMail: false })).status, 200);
  assert.equal(sent.length, 0);
  assert.equal((await orderDoc(id)).autoMail, undefined);
  assert.equal((await admin({ action: "resendMail", orderId: id, type: "notFound" })).status, 200);
  assert.equal(sent.length, 1);
});

test("a revert after 'paid' leaves no not-found mail to send", async () => {
  const id = await claimed();
  await notFound(id);
  const { token } = await orderDoc(id);
  await customer({ action: "paid", token, paymentMethod: "venmo" });
  await act(id, "revert");
  assert.deepEqual(await admin({ action: "resendMail", orderId: id, type: "notFound" }), { status: 409, body: { error: "bad_transition" } });
  assert.equal(sent.length, 1);
});

test("a failing not-found mail never blocks the order change; it can be sent again", async () => {
  answer = "throw";
  const id = await claimed();
  assert.deepEqual(await notFound(id), { status: 200, body: {} });
  assert.equal((await orderDoc(id)).status, "pending_payment");
  assert.equal((await recordOf(id, "notFound")).state, "failed");
  answer = { ok: true, status: 200 };
  assert.equal((await admin({ action: "resendMail", orderId: id, type: "notFound" })).status, 200);
  assert.equal(sent.length, 1);
});

test("not-found mails: switched off, the day's total, and three a day to one address", async () => {
  await admin({ action: "setMailSettings", enabled: false });
  const off = await claimed();
  await notFound(off);
  assert.equal(sent.length, 0);
  await admin({ action: "setMailSettings", enabled: true });

  const states = [];
  for (let i = 0; i < 4; i++) {
    const id = await claimed({ email: "often@example.test" });
    await notFound(id);
    states.push((await recordOf(id, "notFound")).state);
  }
  assert.deepEqual(states, ["sent", "sent", "sent", "limit"]);

  const now = Date.now();
  let room = 0;
  while (await hitRate(db(), "mail:all:day", LIMITS.mailPerDay, DAY, now)) room += 1;
  assert.equal(room, LIMITS.mailPerDay - 3, "the three that went out are in the total");
  const full = await claimed();
  await notFound(full);
  assert.equal((await recordOf(full, "notFound")).state, "limit");
  assert.equal(sent.length, 3);
});

test("the customer's 'emailed' flag is true only when the order mail really went out", async () => {
  const get = async token => (await customer({ action: "get", token })).body.view.emailed;
  const ok = await place();
  assert.equal(ok.res.body.view.emailed, true);
  assert.equal(await get(ok.res.body.token), true);
  const again = await customer({ action: "create", ...ok.form });
  assert.equal(again.body.view.emailed, true, "a retry keeps it");
  answer = { ok: false, status: 500 };
  const bad = await place();
  assert.equal(bad.res.body.view.emailed, false);
  assert.equal(await get(bad.res.body.token), false);
  answer = { ok: true, status: 200 };
  await admin({ action: "setMailSettings", enabled: false });
  assert.equal((await place()).res.body.view.emailed, false);
});

test("after a new link 'emailed' is false until the order mail is sent again", async () => {
  const o = await place();
  const r = await act(o.id, "reissueLink");
  assert.equal(r.status, 200);
  const get = async () => (await customer({ action: "get", token: r.body.token })).body.view;
  assert.equal((await get()).emailed, false);
  assert.ok(!("linkReissuedAt" in (await get())));
  assert.equal((await admin({ action: "resendMail", orderId: o.id, type: "order" })).status, 200, "the new link can be mailed");
  assert.ok(sent.at(-1).text.includes(`/o/${r.body.token}`));
  assert.equal((await get()).emailed, true);
  assert.equal((await admin({ action: "resendMail", orderId: o.id, type: "order" })).status, 409);
});
