import { test } from "node:test";
import assert from "node:assert/strict";
import { adminGate, loginErrorMessage } from "../src/adminGate.js";

test("adminGate lets in only a signed-in user whose claims say admin", () => {
  assert.equal(adminGate(null, null), "signed_out");
  assert.equal(adminGate({ uid: "u" }, {}), "not_admin");
  assert.equal(adminGate({ uid: "u" }, { admin: "true" }), "not_admin");
  assert.equal(adminGate({ uid: "u" }, null), "not_admin");
  assert.equal(adminGate({ uid: "a" }, { admin: true }), "admin");
});

test("loginErrorMessage tells offline and throttling apart from a wrong password", () => {
  assert.equal(loginErrorMessage("auth/network-request-failed"), "인터넷 연결을 확인하고 다시 시도해 주세요");
  assert.equal(loginErrorMessage("auth/too-many-requests"), "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요");
  assert.equal(loginErrorMessage("auth/invalid-credential"), "이메일 또는 비밀번호가 틀렸습니다");
  assert.equal(loginErrorMessage(undefined), "이메일 또는 비밀번호가 틀렸습니다");
});
