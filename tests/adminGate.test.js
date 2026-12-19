import { test } from "node:test";
import assert from "node:assert/strict";
import { adminGate } from "../src/adminGate.js";

test("adminGate lets in only a signed-in user whose claims say admin", () => {
  assert.equal(adminGate(null, null), "signed_out");
  assert.equal(adminGate({ uid: "u" }, {}), "not_admin");
  assert.equal(adminGate({ uid: "u" }, { admin: "true" }), "not_admin");
  assert.equal(adminGate({ uid: "u" }, null), "not_admin");
  assert.equal(adminGate({ uid: "a" }, { admin: true }), "admin");
});
