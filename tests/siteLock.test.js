// The pre-launch lock of the order server, without emulators: a fake database that only knows settings/site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOrderHandler } from "../api/order.js";

const TOKEN = "A".repeat(43);
const ACTIONS = ["create", "get", "paid", "edit", "cancel", "promo", "somethingNew", undefined];
const CLOSED = { status: 403, body: { error: "site_closed" } };

// read(): the settings/site data, undefined for no document, or a throw. Any other database use fails the test.
const fakeDb = read => ({
  doc: path => {
    assert.equal(path, "settings/site");
    return { get: async () => { const data = read(); return { exists: data !== undefined, data: () => data }; } };
  },
  collection: () => assert.fail("a refused request must not reach the database"),
  runTransaction: () => assert.fail("a refused request must not reach the database"),
});
const noAuth = () => ({ verifyIdToken: async () => { throw Object.assign(new Error("bad"), { code: "auth/argument-error" }); } });
const call = (handler, body, headers = {}) => handler({ body, headers, ip: "198.51.100.1", now: Date.now() });
const lock = (read, getAuth = noAuth) => createOrderHandler({ getDb: () => fakeDb(read), getAuth });

test("no settings document: every action is refused before any other database use", async () => {
  const handler = lock(() => undefined);
  for (const action of ACTIONS) assert.deepEqual(await call(handler, { action, token: TOKEN, code: "X" }), CLOSED, String(action));
});

test("only open === true opens the site", async () => {
  for (const data of [{}, { open: false }, { open: "true" }, { open: 1 }, { open: null }]) {
    assert.deepEqual(await call(lock(() => data), { action: "promo", code: "X" }), CLOSED, JSON.stringify(data));
  }
});

test("a state read that fails means closed", async () => {
  const handler = lock(() => { throw Object.assign(new Error("down"), { code: 14 }); });
  assert.deepEqual(await call(handler, { action: "promo", code: "X" }), CLOSED);
  assert.deepEqual(await call(handler, { action: "site" }), { status: 200, body: { open: false } });
});

test("action site answers the state and nothing else", async () => {
  assert.deepEqual(await call(lock(() => ({ open: true, updatedAt: 1, note: "x" })), { action: "site" }), { status: 200, body: { open: true } });
  assert.deepEqual(await call(lock(() => undefined), { action: "site" }), { status: 200, body: { open: false } });
});

test("a token that cannot be checked is treated as a customer's", async () => {
  const down = () => ({ verifyIdToken: async () => { throw new Error("no permission"); } });
  const unconfigured = () => { throw new Error("NOT_CONFIGURED"); };
  for (const getAuth of [noAuth, down, unconfigured]) {
    assert.deepEqual(await call(lock(() => undefined, getAuth), { action: "create" }, { authorization: "Bearer abc" }), CLOSED);
  }
});

test("the token check asks for revoked sessions too, and only admin === true passes", async () => {
  const seen = [];
  const claims = c => () => ({ verifyIdToken: async (...args) => { seen.push(args); return c; } });
  const headers = { authorization: "Bearer tok-1" };
  for (const c of [{}, { admin: "true" }, { admin: false }]) {
    assert.deepEqual(await call(lock(() => undefined, claims(c)), { action: "somethingNew" }, headers), CLOSED);
  }
  assert.deepEqual(await call(lock(() => undefined, claims({ admin: true })), { action: "somethingNew" }, headers), { status: 400, body: { error: "bad_action" } });
  assert.deepEqual(seen.at(-1), ["tok-1", true]);
});

test("an open site never looks at the token", async () => {
  const handler = lock(() => ({ open: true }), () => assert.fail("auth must not be used"));
  assert.deepEqual(await call(handler, { action: "somethingNew" }, { authorization: "Bearer whatever" }), { status: 400, body: { error: "bad_action" } });
});
