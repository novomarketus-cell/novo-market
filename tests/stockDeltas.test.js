import { test } from "node:test";
import assert from "node:assert/strict";
import { stockDeltas } from "../src/stockDeltas.js";

const plain = (stock, extra = {}) => ({ id: "p1", stock, variants: [], ...extra });
const withV = (...vs) => ({ id: "p1", stock: 0, variants: vs.map(([label, stock]) => ({ label, price: 5, stock })) });

test("a changed product stock is one delta", () => {
  assert.deepEqual(stockDeltas(plain(10), plain(14)), [{ productId: "p1", variant: null, delta: 4 }]);
  assert.deepEqual(stockDeltas(plain(10), plain(3)), [{ productId: "p1", variant: null, delta: -7 }]);
});

test("no change gives nothing", () => {
  assert.deepEqual(stockDeltas(plain(10), plain(10)), []);
  assert.deepEqual(stockDeltas(withV(["A", 2]), withV(["A", 2])), []);
});

test("text and number forms of the same stock are the same", () => {
  assert.deepEqual(stockDeltas(plain(10), plain("10")), []);
  assert.deepEqual(stockDeltas(plain(10), plain("12")), [{ productId: "p1", variant: null, delta: 2 }]);
});

test("each flavor is its own delta", () => {
  assert.deepEqual(stockDeltas(withV(["A", 5], ["B", 5]), withV(["A", 8], ["B", 1])), [
    { productId: "p1", variant: "A", delta: 3 },
    { productId: "p1", variant: "B", delta: -4 },
  ]);
});

test("a new flavor gives no delta: its number goes into the product as typed", () => {
  assert.deepEqual(stockDeltas(withV(["A", 5]), withV(["A", 5], ["B", 9])), []);
});

test("a removed flavor gives no delta", () => {
  assert.deepEqual(stockDeltas(withV(["A", 5], ["B", 5]), withV(["A", 5])), []);
});

test("a brand new product gives no delta", () => {
  assert.deepEqual(stockDeltas(null, plain(10)), []);
});

test("turning flavors on or off gives no delta: the typed number is stored as it is", () => {
  assert.deepEqual(stockDeltas(plain(10), withV(["A", 3])), []);
  assert.deepEqual(stockDeltas(withV(["A", 3]), plain(7)), []);
});

test("a blank or missing stock counts as 0", () => {
  assert.deepEqual(stockDeltas(plain(undefined), plain(4)), [{ productId: "p1", variant: null, delta: 4 }]);
  assert.deepEqual(stockDeltas(withV(["A", undefined]), withV(["A", ""])), []);
});

test("a flavor with the same label twice is not guessed at", () => {
  assert.deepEqual(stockDeltas(withV(["A", 1], ["A", 2]), withV(["A", 5], ["A", 9])), []);
});
