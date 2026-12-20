import { test } from "node:test";
import assert from "node:assert/strict";
import { eunNeun } from "../src/korean.js";

test("by the last Hangul letter: with a final consonant 은, without 는", () => {
  assert.equal(eunNeun("딸기"), "는");
  assert.equal(eunNeun("소고기볼"), "은");
  assert.equal(eunNeun("  단호박  "), "은");
});
test("a bracketed ending is skipped", () => {
  assert.equal(eunNeun("푸른들 키즈 (30g)"), "는");
  assert.equal(eunNeun("소고기볼 (20개입)"), "은");
  assert.equal(eunNeun("딸기(냉동)"), "는");
  assert.equal(eunNeun("한우 (소) (대)"), "는");
  assert.equal(eunNeun("현미죽 [신제품]"), "은");
});
test("trailing symbols are skipped", () => {
  assert.equal(eunNeun("딸기!"), "는");
  assert.equal(eunNeun("김치 - "), "는");
});
test("unsure cases keep the 은(는) fallback", () => {
  for (const n of ["BEEFBALL", "Apple 3pcs", "", null, undefined, "(30g)", "123"]) assert.equal(eunNeun(n), "은(는)");
});
