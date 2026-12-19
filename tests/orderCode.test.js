import { test } from "node:test";
import assert from "node:assert/strict";
import { dammDigit, makeCode, isValidCode, randomBody } from "../server/orderCode.js";

test("damm check digit", () => {
  assert.equal(dammDigit("572"), "4");
});

test("a made code is valid and shaped N-ddddd", () => {
  const c = makeCode("4827");
  assert.match(c, /^N-4827\d$/);
  assert.equal(isValidCode(c), true);
});

test("one wrong digit or two swapped digits never make another valid code", () => {
  for (const body of ["4827", "0000", "1234567", "9081"]) {
    const d = makeCode(body).slice(2);
    for (let i = 0; i < d.length; i++) for (let n = 0; n < 10; n++) {
      if (String(n) === d[i]) continue;
      assert.equal(isValidCode("N-" + d.slice(0, i) + n + d.slice(i + 1)), false);
    }
    for (let i = 0; i < d.length - 1; i++) {
      if (d[i] === d[i + 1]) continue;
      assert.equal(isValidCode("N-" + d.slice(0, i) + d[i + 1] + d[i] + d.slice(i + 2)), false);
    }
  }
});

test("other shapes are not codes", () => {
  for (const s of ["N-1560", "1560", "n-" + makeCode("4827").slice(2), makeCode("4827") + "1", "NM-ABC-1234", "", " " + makeCode("4827"), null, undefined, 48273]) {
    assert.equal(isValidCode(s), false, String(s));
  }
});

test("randomBody uses the given source", () => {
  assert.equal(randomBody(4, () => 7), "7777");
  assert.match(randomBody(6), /^\d{6}$/);
});
