import { test } from "node:test";
import assert from "node:assert/strict";
import { productQty, minShortfall, withLineQty } from "../src/cart.js";

const noodle = { id: "pN", minQty: 2, mixMatch: true };
const cl = (pid, variant, qty) => ({ id: variant ? `${pid}__${variant}` : pid, productId: pid, ...(variant ? { variant } : {}), qty });

test("productQty sums cart and order lines of one product only", () => {
  assert.equal(productQty("pN", [cl("pN", "일반맛", 2), cl("pN", "시금치맛", 1), cl("pX", null, 5)]), 3);
  assert.equal(productQty("pN", [{ id: "pN", variant: "일반맛", qty: 2 }, { id: "pN", variant: "단호박맛", qty: 1 }]), 3);
  assert.equal(productQty("pN", []), 0);
});

test("minShortfall counts every flavor together", () => {
  assert.equal(minShortfall(noodle, [cl("pN", "일반맛", 1)]), 1);
  assert.equal(minShortfall(noodle, [cl("pN", "일반맛", 1), cl("pN", "시금치맛", 1)]), 0);
});

test("minShortfall never blocks a product that is not in the cart or has no minimum", () => {
  assert.equal(minShortfall(noodle, [cl("pX", null, 1)]), 0);
  assert.equal(minShortfall({ id: "pX" }, [cl("pX", null, 1)]), 0);
});

test("withLineQty adds, updates and removes one line", () => {
  const make = q => ({ id: "pN__시금치맛", productId: "pN", variant: "시금치맛", qty: q });
  const start = [cl("pN", "일반맛", 2), cl("pX", null, 1)];
  const added = withLineQty(start, "pN__시금치맛", 1, make);
  assert.deepEqual(added.map(l => [l.id, l.qty]), [["pN__일반맛", 2], ["pX", 1], ["pN__시금치맛", 1]]);
  const updated = withLineQty(added, "pN__일반맛", 3, make);
  assert.deepEqual(updated.map(l => [l.id, l.qty]), [["pN__일반맛", 3], ["pX", 1], ["pN__시금치맛", 1]]);
  const removed = withLineQty(updated, "pN__일반맛", 0, make);
  assert.deepEqual(removed.map(l => [l.id, l.qty]), [["pX", 1], ["pN__시금치맛", 1]]);
  assert.equal(start.length, 2, "input is not mutated");
});
