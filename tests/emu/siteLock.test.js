// The pre-launch lock through both endpoints against the Auth and Firestore emulators: `npm run test:emu`.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getAdminAuth } from "../../server/firebaseAdmin.js";
import { handle as orderHandle } from "../../api/order.js";
import { handle as adminHandle } from "../../api/admin.js";
import {
  requireEmulators, db, clearFirestore, seedProduct, stockOf, valid, seedOrder, idTokenFor, openSite, countDocs,
} from "./helpers.js";

const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "lock-admin@example.test";
const USER_EMAIL = "lock-user@example.test";
const IP = "198.51.100.30";
const CLOSED = { status: 403, body: { error: "site_closed" } };

const bearer = token => (token ? { authorization: `Bearer ${token}` } : {});
const call = (body, token) => orderHandle({ body, headers: bearer(token), ip: IP, now: Date.now() });
const admin = (body, token) => adminHandle({ body, headers: bearer(token), ip: IP, now: Date.now() });

let adminToken, userToken;
const account = async (email, claims) => {
  const auth = getAdminAuth();
  try { await auth.deleteUser((await auth.getUserByEmail(email)).uid); } catch { /* not there yet */ }
  const u = await auth.createUser({ email, password: PASSWORD });
  if (claims) await auth.setCustomUserClaims(u.uid, claims);
  return { uid: u.uid, token: await idTokenFor(email, PASSWORD) };
};
before(async () => {
  requireEmulators();
  adminToken = (await account(ADMIN_EMAIL, { admin: true })).token;
  userToken = (await account(USER_EMAIL)).token;
});
// No settings/site document: the state right after the first deploy.
beforeEach(async () => {
  await clearFirestore();
  await seedProduct("puff", { price: 20, stock: 50 });
  await db().doc("promos/TEN").set({ code: "TEN", type: "percent", value: 10, active: true });
});

// An order that already exists, with a token a customer holds.
const existing = async () => {
  const id = await seedOrder({ status: "pending_payment", stockDeducted: true });
  const data = (await db().doc(`orders/${id}`).get()).data();
  return { id, token: data.token, data };
};
const customerRequests = token => [
  { action: "create", ...valid() },
  { action: "get", token },
  { action: "paid", token, paymentMethod: "zelle" },
  { action: "edit", token, lines: [{ id: "puff", qty: 2 }], expectedTotal: 49 },
  { action: "cancel", token },
  { action: "promo", code: "TEN" },
  { action: "somethingAddedLater" },
];
const assertRefusedWithoutTrace = async idToken => {
  const order = await existing();
  for (const body of customerRequests(order.token)) assert.deepEqual(await call(body, idToken), CLOSED, body.action);
  assert.equal(await countDocs("orders"), 1);
  assert.deepEqual((await db().doc(`orders/${order.id}`).get()).data(), order.data);
  assert.equal(await countDocs(`orders/${order.id}/events`), 0);
  assert.equal(await stockOf("puff"), 50);
  for (const c of ["rateLimits", "orderCodes", "orderRequests", "stockLog"]) assert.equal(await countDocs(c), 0, c);
};

test("no settings document: every customer action is refused and nothing changes", async () => {
  await assertRefusedWithoutTrace();
});

test("open: false is refused the same way", async () => {
  await openSite(false);
  await assertRefusedWithoutTrace();
});

test("closed: a signed-in non-admin token is refused", async () => {
  await assertRefusedWithoutTrace(userToken);
});

test("closed: a made-up token is refused", async () => {
  await assertRefusedWithoutTrace("not-a-token");
});

test("closed: a revoked admin token is refused", async () => {
  const gone = await account("lock-revoked@example.test", { admin: true });
  // Revocation is compared in whole seconds: let the token's second pass first.
  await new Promise(r => setTimeout(r, 1100));
  await getAdminAuth().revokeRefreshTokens(gone.uid);
  await assertRefusedWithoutTrace(gone.token);
});

test("closed: the admin's token places, reads, pays and prices a test order", async () => {
  const c = await call({ action: "create", ...valid() }, adminToken);
  assert.equal(c.status, 200, JSON.stringify(c));
  assert.equal((await call({ action: "get", token: c.body.token }, adminToken)).status, 200);
  assert.equal((await call({ action: "promo", code: "TEN" }, adminToken)).status, 200);
  const p = await call({ action: "paid", token: c.body.token, paymentMethod: "venmo" }, adminToken);
  assert.equal(p.status, 200, JSON.stringify(p));
  assert.equal(p.body.view.status, "payment_submitted");
  assert.equal(await stockOf("puff"), 49);
  // the same order stays closed to the customer side
  assert.deepEqual(await call({ action: "get", token: c.body.token }), CLOSED);
});

test("action site tells anyone open or not, and nothing else", async () => {
  assert.deepEqual(await call({ action: "site" }), { status: 200, body: { open: false } });
  await openSite();
  assert.deepEqual(await call({ action: "site" }), { status: 200, body: { open: true } });
});

test("open: customers order as before, with no token or a bad one", async () => {
  await openSite();
  assert.equal((await call({ action: "create", ...valid() })).status, 200);
  assert.equal((await call({ action: "create", ...valid() }, "not-a-token")).status, 200);
  assert.equal((await call({ action: "promo", code: "TEN" })).status, 200);
});

test("only the admin reads or changes the state", async () => {
  for (const body of [{ action: "siteStatus" }, { action: "siteSet", open: true }]) {
    assert.deepEqual(await admin(body), { status: 401, body: { error: "unauthorized" } });
    assert.deepEqual(await admin(body, "not-a-token"), { status: 401, body: { error: "unauthorized" } });
    assert.deepEqual(await admin(body, userToken), { status: 403, body: { error: "forbidden" } });
  }
  assert.equal((await db().doc("settings/site").get()).exists, false);
});

test("the owner opens the shop and closes it again", async () => {
  assert.deepEqual(await admin({ action: "siteStatus" }, adminToken), { status: 200, body: { open: false } });
  assert.deepEqual(await admin({ action: "siteSet", open: true }, adminToken), { status: 200, body: { open: true } });
  assert.deepEqual(await admin({ action: "siteStatus" }, adminToken), { status: 200, body: { open: true } });
  assert.equal((await call({ action: "create", ...valid() })).status, 200);
  assert.deepEqual(await admin({ action: "siteSet", open: false }, adminToken), { status: 200, body: { open: false } });
  assert.deepEqual(await call({ action: "create", ...valid() }), CLOSED);
});

test("siteSet takes only a boolean", async () => {
  for (const open of [undefined, "true", 1, null]) {
    assert.deepEqual(await admin({ action: "siteSet", open }, adminToken), { status: 400, body: { error: "bad_input" } }, String(open));
  }
  assert.equal((await db().doc("settings/site").get()).exists, false);
});
