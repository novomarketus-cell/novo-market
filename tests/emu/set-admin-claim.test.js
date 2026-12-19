// Runs against the Auth emulator only: `npm run test:emu`.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { setAdminClaim } from "../../scripts/set-admin-claim.mjs";

let auth;
before(() => {
  if (!process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw new Error("FIREBASE_AUTH_EMULATOR_HOST is not set. Run these tests with `npm run test:emu` so they never reach a real project.");
  auth = getAuth(initializeApp({ projectId: "demo-novo" }));
});

test("setAdminClaim merges admin:true into existing claims and returns the uid", async () => {
  const { uid } = await auth.createUser({ email: "a@example.test" });
  await auth.setCustomUserClaims(uid, { beta: true });
  assert.equal(await setAdminClaim(auth, "a@example.test"), uid);
  assert.deepEqual((await auth.getUser(uid)).customClaims, { beta: true, admin: true });
});

test("setAdminClaim rejects with NO_SUCH_USER for an unknown email", async () => {
  await assert.rejects(setAdminClaim(auth, "nobody@example.test"), { message: "NO_SUCH_USER" });
});

test("CLI sets the claim against the emulator and prints the uid", async () => {
  const { uid } = await auth.createUser({ email: "b@example.test" });
  const r = spawnSync("node", ["scripts/set-admin-claim.mjs", "b@example.test"], { env: process.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(uid) && r.stdout.includes("admin claim set") && r.stdout.includes("target: emulator"), r.stdout);
  assert.equal((await auth.getUser(uid)).customClaims.admin, true);
});

test("CLI refuses to run with neither FIREBASE_AUTH_EMULATOR_HOST nor GOOGLE_APPLICATION_CREDENTIALS", () => {
  const env = { ...process.env };
  delete env.FIREBASE_AUTH_EMULATOR_HOST;
  delete env.GOOGLE_APPLICATION_CREDENTIALS;
  const r = spawnSync("node", ["scripts/set-admin-claim.mjs", "b@example.test"], { env, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  const out = r.stdout + r.stderr;
  assert.ok(out.includes("FIREBASE_AUTH_EMULATOR_HOST") && out.includes("GOOGLE_APPLICATION_CREDENTIALS"), out);
});
