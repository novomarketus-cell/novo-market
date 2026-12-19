// The admin endpoint's token check with a stand-in auth (the emulator test covers the real one).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdminHandler } from "../api/admin.js";

const authErr = code => Object.assign(new Error("x"), { code });
const handlerWith = verify => {
  const calls = [];
  const h = createAdminHandler({
    getDb: () => ({}), // never reached for a refused token or an unknown action
    getAuth: () => ({ verifyIdToken: async (...args) => { calls.push(args); return verify(...args); } }),
  });
  return { calls, run: body => h({ body, headers: { authorization: "Bearer tok" }, now: 0 }) };
};

test("the admin token is verified with the revocation and disabled-account check", async () => {
  const { calls, run } = handlerWith(async () => ({ admin: true }));
  assert.equal((await run({ action: "nope" })).status, 400);
  assert.deepEqual(calls, [["tok", true]]);
});

test("revoked, disabled, expired, deleted or malformed tokens are 401", async () => {
  for (const code of ["auth/id-token-revoked", "auth/user-disabled", "auth/id-token-expired", "auth/user-not-found", "auth/argument-error", "auth/invalid-id-token"]) {
    const { run } = handlerWith(async () => { throw authErr(code); });
    assert.deepEqual(await run({ action: "stock" }), { status: 401, body: { error: "unauthorized" } }, code);
  }
});

test("any other failure while checking the token is not taken for a bad token", async () => {
  const { run } = handlerWith(async () => { throw authErr("auth/insufficient-permission"); });
  await assert.rejects(run({ action: "stock" }), { code: "auth/insufficient-permission" });
});
