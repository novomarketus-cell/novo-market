import { test } from "node:test";
import assert from "node:assert/strict";
import { productQty, minShortfall, withLineQty, flavorRows, editShortfall, packStepOf, packMismatch, editPackMismatch } from "../src/cart.js";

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

test("flavorRows keeps a sold-out flavor that is still in the cart, and lines whose flavor is gone", () => {
  const p = { id: "pN", variants: [{ label: "일반맛", stock: 20 }, { label: "시금치맛", stock: 0 }, { label: "단호박맛", stock: 5 }] };
  const rows = flavorRows(p, [cl("pN", "일반맛", 2), cl("pN", "시금치맛", 1), cl("pN", "옛맛", 1), cl("pX", null, 3)]);
  assert.deepEqual(rows.map(r => [r.label, r.q, r.cap, r.sold, r.left, !!r.orphan]), [
    ["일반맛", 2, 20, false, 0, false],
    ["시금치맛", 1, 0, true, 0, false],
    ["단호박맛", 0, 5, false, 5, false],
    ["옛맛", 1, 0, true, 0, true],
  ]);
});

test("editShortfall only blocks an edit that changes a short product", () => {
  const p = { id: "pN", minQty: 2 };
  const ol = (variant, qty) => ({ id: "pN", variant, qty });
  const other = { id: "pX", qty: 1 };
  assert.equal(editShortfall(p, [ol("일반맛", 1), other], [ol("일반맛", 1)]), 0, "old order with 1 box can still change other items");
  assert.equal(editShortfall(p, [ol("일반맛", 2)], [ol("일반맛", 1)]), 1);
  assert.equal(editShortfall(p, [other], [other, ol("일반맛", 1)]), 1);
  assert.equal(editShortfall(p, [ol("일반맛", 1)], [ol("일반맛", 2)]), 0);
});

const box = { id: "pB", minQty: 5, packStep: 5, mixMatch: true };

test("packStepOf: 0, 1, text and junk mean no pack size", () => {
  assert.equal(packStepOf(box), 5);
  for (const v of [undefined, null, 0, 1, -5, "abc", NaN]) assert.equal(packStepOf({ packStep: v }), 0);
  assert.equal(packStepOf({ packStep: "5" }), 5);
  assert.equal(packStepOf(null), 0);
});

test("packMismatch counts every flavor together and returns the quantity that is off", () => {
  assert.equal(packMismatch(box, [cl("pB", "A", 2), cl("pB", "B", 3)]), 0);
  assert.equal(packMismatch(box, [cl("pB", "A", 4), cl("pB", "B", 3)]), 7);
  assert.equal(packMismatch(box, [cl("pB", "A", 10)]), 0);
  assert.equal(packMismatch(box, [cl("pB", "A", 15)]), 0);
  assert.equal(packMismatch(box, [cl("pB", "A", 9)]), 9);
});

test("packMismatch never blocks a product that is not in the cart or has no pack size", () => {
  assert.equal(packMismatch(box, [cl("pX", null, 7)]), 0);
  assert.equal(packMismatch({ id: "pX" }, [cl("pX", null, 7)]), 0);
  assert.equal(packMismatch({ id: "pX", packStep: 0 }, [cl("pX", null, 7)]), 0);
});

test("editPackMismatch only blocks an edit that changes that product's quantity", () => {
  const ol = (v, qty) => ({ id: "pB", variant: v, qty });
  const other = { id: "pO", qty: 1 };
  assert.equal(editPackMismatch(box, [ol("A", 7)], [ol("A", 7), other]), 0, "an old odd-sized order can still change other items");
  assert.equal(editPackMismatch(box, [ol("A", 5)], [ol("A", 7)]), 7);
  assert.equal(editPackMismatch(box, [ol("A", 5)], [ol("A", 10)]), 0);
  assert.equal(editPackMismatch(box, [other], [other, ol("A", 3)]), 3);
  assert.equal(editPackMismatch(box, [ol("A", 5)], [other]), 0, "removing the product is fine");
});
