// The two endpoints against the Auth and Firestore emulators: `npm run test:emu`.
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { getDb, getAdminAuth } from "../../server/firebaseAdmin.js";
import { vercelHandler, clientIp } from "../../server/http.js";
import { handle as orderHandle, createOrderHandler } from "../../api/order.js";
import orderDefault from "../../api/order.js";
import { handle as adminHandle } from "../../api/admin.js";
import {
  requireEmulators, db, clearFirestore, seedProduct, stockOf, valid, seedOrder, idTokenFor, orderByToken, openSite,
} from "./helpers.js";

const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "api-admin@example.test";
const USER_EMAIL = "api-user@example.test";
const IP = "198.51.100.20";
const call = (body, over = {}) => orderHandle({ body, headers: {}, ip: IP, now: Date.now(), ...over });
const admin = (body, token) => adminHandle({ body, headers: token ? { authorization: `Bearer ${token}` } : {}, ip: IP, now: Date.now() });

let adminToken, userToken, server, base;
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
  server = http.createServer(orderDefault);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(r => server.close(r)));
beforeEach(async () => {
  await clearFirestore();
  await openSite();
  await seedProduct("puff", { price: 20, stock: 50 });
});

test("get with a short token, a token with a bad character, and an unknown token all answer the same 404", async () => {
  const bad = "!" + "A".repeat(42);
  for (const token of ["abc", bad, "A".repeat(43), undefined, 12]) {
    assert.deepEqual(await call({ action: "get", token }), { status: 404, body: { error: "not_found" } }, String(token));
  }
});

test("malformed token answers the same 404 body as an unknown token, with no database read", async () => {
  let reads = 0;
  const counting = createOrderHandler({ getDb: () => { reads += 1; return getDb(); } });
  const ctx = body => ({ body, headers: {}, ip: IP, now: Date.now() });
  const unknown = await counting(ctx({ action: "get", token: "A".repeat(43) }));
  assert.equal(reads, 1);
  reads = 0;
  for (const action of ["get", "paid", "edit", "cancel"]) {
    const r = await counting(ctx({ action, token: "short" }));
    assert.deepEqual(r, unknown, action);
  }
  assert.equal(reads, 0);
});

test("create with a bad email is 400 bad_input naming the field", async () => {
  assert.deepEqual(await call({ action: "create", ...valid({ email: "nope" }) }), { status: 400, body: { error: "bad_input", detail: { field: "email" } } });
});

test("create, then get, paid, and a refused edit, through the endpoint", async () => {
  const c = await call({ action: "create", ...valid() });
  assert.equal(c.status, 200, JSON.stringify(c));
  assert.equal(c.body.view.total, 29);
  assert.deepEqual(await call({ action: "get", token: c.body.token }), { status: 200, body: { view: c.body.view } });
  const e = await call({ action: "edit", token: c.body.token, lines: [{ id: "puff", qty: 2 }], expectedTotal: 1 });
  assert.equal(e.status, 409);
  assert.equal(e.body.error, "total_changed");
  assert.equal(e.body.detail.total, 49);
  const p = await call({ action: "paid", token: c.body.token, paymentMethod: "zelle" });
  assert.equal(p.status, 200);
  assert.equal(p.body.view.status, "payment_submitted");
  assert.equal((await call({ action: "cancel", token: c.body.token })).body.error, "not_cancellable");
});

test("create stores addr2 on the order when given, nothing when not, and refuses one over 40 characters", async () => {
  const withApt = await call({ action: "create", ...valid({ addr2: "apt 204" }) });
  assert.equal(withApt.status, 200, JSON.stringify(withApt));
  assert.equal((await orderByToken(withApt.body.token)).customer.addr2, "APT 204");
  assert.ok(!JSON.stringify(withApt.body).includes("APT 204")); // the customer's own view never shows it
  const without = await call({ action: "create", ...valid() });
  assert.equal(without.status, 200);
  assert.equal("addr2" in (await orderByToken(without.body.token)).customer, false);
  const long = await call({ action: "create", ...valid({ addr2: "x".repeat(41) }) });
  assert.deepEqual(long, { status: 400, body: { error: "bad_input", detail: { field: "addr2" } } });
  const pickup = await call({ action: "create", ...valid({ deliveryMethod: "buena_park", addr2: "apt 5", expectedTotal: 20 }) });
  assert.equal(pickup.status, 200, JSON.stringify(pickup));
  assert.equal("addr2" in (await orderByToken(pickup.body.token)).customer, false);
});

test("domain refusals are 409: out_of_stock on create", async () => {
  await seedProduct("puff", { price: 20, stock: 0 });
  const r = await call({ action: "create", ...valid() });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, "out_of_stock");
});

test("customer response bodies contain neither the street address, ZIP, gate code, email nor token of any order", async () => {
  const other = await seedOrder({ status: "pending_payment", stockDeducted: true, customer: { name: "OTHER", address: "99 OTHER RD", city: "X", state: "CA", zip: "90001", gateCode: "OTHER-GATE" }, email: "other@example.test" });
  const otherToken = (await db().doc(`orders/${other}`).get()).data().token;
  const raw = valid({ deliveryMethod: "irvine", address: "123 MAPLE ST", city: "Irvine", state: "CA", zip: "", gateCode: "GATE-4455", email: "private@example.test", expectedTotal: 20 });
  const c = await call({ action: "create", ...raw });
  assert.equal(c.status, 200, JSON.stringify(c));
  const token = c.body.token;
  const bodies = [
    { ...c.body, token: undefined },
    (await call({ action: "get", token })).body,
    (await call({ action: "edit", token, lines: [{ id: "puff", qty: 2 }], expectedTotal: 40 })).body,
    (await call({ action: "paid", token, paymentMethod: "venmo", senderName: "SENDER NAME" })).body,
    (await call({ action: "get", token })).body,
    (await call({ action: "get", token: otherToken })).body,
  ];
  const text = JSON.stringify(bodies);
  for (const secret of ["123 MAPLE ST", "GATE-4455", "private@example.test", token, "99 OTHER RD", "90001", "OTHER-GATE", "other@example.test", otherToken, "SENDER NAME", "92618"])
    assert.ok(!text.includes(secret), `leaked ${secret.length > 20 ? "a token" : secret}`);
});

test("unknown action is 400, a body that is not an object is 400", async () => {
  assert.equal((await call({ action: "drop" })).status, 400);
  assert.equal((await call(null)).status, 400);
  assert.equal((await call([1])).status, 400);
});

test("an unknown or inactive promo is bad_promo; an active one is returned", async () => {
  await db().doc("promos/OFF").set({ code: "OFF", type: "fixed", value: 5, active: false });
  await db().doc("promos/TEN").set({ code: "TEN", type: "percent", value: 10, active: true });
  assert.deepEqual(await call({ action: "promo", code: "NOPE" }), { status: 404, body: { error: "bad_promo" } });
  assert.deepEqual(await call({ action: "promo", code: "OFF" }), { status: 404, body: { error: "bad_promo" } });
  assert.deepEqual(await call({ action: "promo", code: "ten" }), { status: 200, body: { promo: { code: "TEN", type: "percent", value: 10, minOrder: 0 } } });
});

test("the 31st promo lookup from one ip is rate_limited", async () => {
  for (let i = 0; i < 30; i++) assert.equal((await call({ action: "promo", code: "NOPE" }, { ip: "203.0.113.77" })).status, 404);
  assert.deepEqual(await call({ action: "promo", code: "NOPE" }, { ip: "203.0.113.77" }), { status: 429, body: { error: "rate_limited" } });
  assert.equal((await call({ action: "promo", code: "NOPE" }, { ip: "203.0.113.78" })).status, 404);
});

test("the 11th create from one ip within an hour is rate_limited", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await call({ action: "create", ...valid() }, { ip: "203.0.113.90" })).status, 200);
  assert.deepEqual(await call({ action: "create", ...valid() }, { ip: "203.0.113.90" }), { status: 429, body: { error: "rate_limited" } });
});

test("an unknown ip header is limited more strictly but never skips the limit", async () => {
  // No usable IP header: every such caller shares one counter, so ten creates from different people use it up.
  const ip = clientIp({});
  assert.equal(ip, "unknown");
  for (let i = 0; i < 10; i++) assert.equal((await call({ action: "create", ...valid() }, { ip })).status, 200);
  assert.equal((await call({ action: "create", ...valid() }, { ip: clientIp({ "x-forwarded-for": "" }) })).status, 429);
  assert.equal((await call({ action: "create", ...valid() }, { ip: clientIp({ "x-vercel-forwarded-for": "203.0.113.200" }) })).status, 200);
});

test("admin endpoint: no header 401, non-admin token 403, admin token 200", async () => {
  const id = await seedOrder({ status: "pending_payment", stockDeducted: true });
  const req = { action: "order", orderId: id, orderAction: "confirm" };
  assert.deepEqual(await admin(req), { status: 401, body: { error: "unauthorized" } });
  assert.deepEqual(await admin(req, "not-a-token"), { status: 401, body: { error: "unauthorized" } });
  assert.deepEqual(await admin(req, userToken), { status: 403, body: { error: "forbidden" } });
  const r = await admin(req, adminToken);
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal((await db().doc(`orders/${id}`).get()).data().status, "confirmed");
  assert.deepEqual(await admin({ action: "order", orderId: "missing", orderAction: "confirm" }, adminToken), { status: 404, body: { error: "not_found" } });
  assert.equal((await admin({ action: "order", orderId: id, orderAction: "fly" }, adminToken)).status, 400);
  assert.equal((await admin({ action: "launch" }, adminToken)).status, 400);
});

test("admin reissueLink returns the new token", async () => {
  const c = await call({ action: "create", ...valid() });
  const stored = await orderByToken(c.body.token);
  const r = await admin({ action: "order", orderId: stored.id, orderAction: "reissueLink" }, adminToken);
  assert.equal(r.status, 200);
  assert.match(r.body.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await call({ action: "get", token: c.body.token })).status, 404);
});

test("admin stock: below zero is 409 would_go_negative; a positive delta returns the stock", async () => {
  assert.deepEqual(await admin({ action: "stock", productId: "puff", delta: -99 }, adminToken), { status: 409, body: { error: "would_go_negative" } });
  assert.deepEqual(await admin({ action: "stock", productId: "puff", delta: 2 }, adminToken), { status: 200, body: { stock: 52 } });
  assert.equal(await stockOf("puff"), 52);
});

test("admin tracking ships a confirmed order and lists a skipped one", async () => {
  await seedOrder({ orderNum: "NM-77", status: "confirmed", stockDeducted: true });
  const r = await admin({ action: "tracking", rows: [{ orderNum: "NM-77", trackingNum: "1Z1" }, { orderNum: "NM-78", trackingNum: "1Z2" }] }, adminToken);
  assert.deepEqual(r, { status: 200, body: { matched: [{ orderNum: "NM-77", kind: "shipped" }], skipped: [{ orderNum: "NM-78", reason: "not_found" }] } });
});

// An admin whose sessions were revoked, or whose account was disabled, is refused with a token issued before.
const freshAdmin = async email => {
  const auth = getAdminAuth();
  try { await auth.deleteUser((await auth.getUserByEmail(email)).uid); } catch { /* not there yet */ }
  const u = await auth.createUser({ email, password: PASSWORD });
  await auth.setCustomUserClaims(u.uid, { admin: true });
  const token = await idTokenFor(email, PASSWORD);
  return { uid: u.uid, token };
};
const stockReq = { action: "stock", productId: "puff", delta: 1 };

test("admin endpoint: a revoked admin token is 401", async () => {
  const { uid, token } = await freshAdmin("api-revoked@example.test");
  assert.equal((await admin(stockReq, token)).status, 200);
  // Revocation is compared in whole seconds: let the token's second pass first.
  await new Promise(r => setTimeout(r, 1100));
  await getAdminAuth().revokeRefreshTokens(uid);
  assert.deepEqual(await admin(stockReq, token), { status: 401, body: { error: "unauthorized" } });
});

test("admin endpoint: a disabled admin account is 401", async () => {
  const { uid, token } = await freshAdmin("api-disabled@example.test");
  await getAdminAuth().updateUser(uid, { disabled: true });
  assert.deepEqual(await admin(stockReq, token), { status: 401, body: { error: "unauthorized" } });
});

test("request without content-type json is 415", async () => {
  const post = (headers, body) => fetch(`${base}/api/order`, { method: "POST", headers, body });
  const form = await post({ "content-type": "application/x-www-form-urlencoded" }, "action=get&token=x");
  assert.equal(form.status, 415);
  assert.equal(form.headers.get("cache-control"), "no-store");
  assert.equal((await post({ "content-type": "text/plain" }, JSON.stringify({ action: "get", token: "x" }))).status, 415);
  assert.equal((await post({}, JSON.stringify({ action: "get", token: "x" }))).status, 415);
  const okRes = await post({ "content-type": "application/json; charset=utf-8" }, JSON.stringify({ action: "get", token: "x" }));
  assert.equal(okRes.status, 404);
  assert.deepEqual(await okRes.json(), { error: "not_found" });
  assert.equal(okRes.headers.get("cache-control"), "no-store");
  assert.equal((await fetch(`${base}/api/order`)).status, 405);
  assert.equal((await post({ "content-type": "application/json" }, "{not json")).status, 400);
});

// Runs the order endpoint in a child process with the given environment and returns its status, body and output.
const ORDER_URL = new URL("../../api/order.js", import.meta.url).href;
const runChild = env => {
  const script = `
    import http from "node:http";
    const { default: handler } = await import(${JSON.stringify(ORDER_URL)});
    const srv = http.createServer(handler);
    await new Promise(r => srv.listen(0, "127.0.0.1", r));
    const res = await fetch("http://127.0.0.1:" + srv.address().port + "/api/order", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "get", token: "A".repeat(43) }) });
    console.log("RESULT " + res.status + " " + await res.text());
    srv.close();`;
  const clean = { ...process.env };
  for (const k of ["FIRESTORE_EMULATOR_HOST", "FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_SERVICE_ACCOUNT", "GOOGLE_APPLICATION_CREDENTIALS"]) delete clean[k];
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...clean, ...env }, encoding: "utf8", timeout: 30000 });
  const m = /RESULT (\d+) (.*)/.exec(r.stdout);
  return { status: m && Number(m[1]), body: m && m[2], output: r.stdout + r.stderr };
};

test("NOT_CONFIGURED becomes 503 not_configured", () => {
  const r = runChild({});
  assert.equal(r.status, 503, r.output);
  assert.deepEqual(JSON.parse(r.body), { error: "not_configured" });
});

test("no response body and no log line contains the service account private key", () => {
  const MARK = "SECRETKEYMATERIALdoNotLeak0123456789";
  const pem = `-----BEGIN PRIVATE KEY-----\\n${MARK}\\n-----END PRIVATE KEY-----\\n`;
  const account = JSON.stringify({ type: "service_account", project_id: "demo-novo-unused", client_email: "x@example.test", private_key: pem });
  for (const value of [account, account.slice(0, account.indexOf(MARK) + 20), `{"private_key": ${MARK}}`]) {
    const r = runChild({ FIREBASE_SERVICE_ACCOUNT: value });
    assert.equal(r.status, 503, r.output.replaceAll(MARK, "<key>"));
    assert.ok(!r.output.includes(MARK) && !r.body.includes(MARK), "the key showed up in the output");
    assert.ok(!r.output.includes("BEGIN PRIVATE KEY"), "the key header showed up in the output");
  }
});
