import { test } from "node:test";
import assert from "node:assert/strict";
import { planReorder, canReorder } from "../src/reorder.js";
import { cartLineOf } from "../src/cart.js";

const P = [
  { id: "a", nameKo: "A", price: 10, stock: 5 },
  { id: "b", nameKo: "B", price: 10, stock: 0 },
  { id: "c", nameKo: "C", price: 10, stock: 9, active: false },
  { id: "d", nameKo: "D", price: 10, stock: 9, variants: [{ label: "Beef", price: 12, stock: 3 }, { label: "Pork", price: 12, stock: 0 }, { label: "Odd", price: 0, stock: 4 }] },
];
const run = (items, cart = []) => planReorder(items, P, cart, cartLineOf);

test("adds lines at the live price and counts them", () => {
  const r = run([{ id: "a", qty: 2, price: 1 }]);
  assert.equal(r.added, 1); assert.equal(r.cart[0].qty, 2); assert.equal(r.cart[0].price, 10); assert.deepEqual(r.notices, []);
});
test("skips missing, inactive, sold out, gone flavors and unpriced flavors", () => {
  const r = run([{ id: "zz", qty: 1 }, { id: "c", qty: 1 }, { id: "b", qty: 1 }, { id: "d", qty: 1, variant: "Pork" }, { id: "d", qty: 1, variant: "Fish" }, { id: "d", qty: 1, variant: "Odd" }, { id: "d", qty: 1 }]);
  assert.equal(r.added, 0); assert.equal(r.cart.length, 0);
  assert.deepEqual(r.notices.map(n => n.kind), ["gone", "gone", "soldOut", "soldOut", "optionGone", "noPrice", "optionGone"]);
});
test("lowers the quantity to the stock", () => {
  const r = run([{ id: "a", qty: 9 }]);
  assert.equal(r.cart[0].qty, 5); assert.deepEqual(r.notices.map(n => [n.kind, n.qty]), [["reduced", 5]]);
});
test("merges with the same product and flavor already in the cart, within stock", () => {
  const cart = [cartLineOf(P[3], P[3].variants[0], 2)];
  const r = run([{ id: "d", qty: 2, variant: "Beef" }], cart);
  assert.equal(r.cart.length, 1); assert.equal(r.cart[0].qty, 3); assert.equal(r.notices[0].kind, "reduced");
});
test("a cart already at stock stays as it is and nothing counts as added", () => {
  const r = run([{ id: "a", qty: 1 }], [cartLineOf(P[0], null, 5)]);
  assert.equal(r.added, 0); assert.equal(r.cart[0].qty, 5); assert.equal(r.notices[0].kind, "reduced");
});
test("does not change the cart it was given", () => {
  const cart = [cartLineOf(P[0], null, 1)]; run([{ id: "a", qty: 2 }], cart); assert.equal(cart[0].qty, 1);
});
test("button shows only after payment was sent, or when cancelled", () => {
  const items = [{ id: "a", qty: 1 }];
  assert.equal(canReorder({ status: "pending_payment", showPayInfo: true, canEdit: true, items }), false);
  assert.equal(canReorder({ status: "pending_payment", expired: true, items }), false);
  assert.equal(canReorder({ status: "payment_submitted", canEdit: true, items }), false);
  assert.equal(canReorder({ status: "payment_submitted", items }), true);
  for (const s of ["confirmed", "shipped", "delivered", "cancelled"]) assert.equal(canReorder({ status: s, items }), true);
  assert.equal(canReorder({ status: "delivered", items: [] }), false);
});

test("a pack-size product that ends up off its pack size gets a pack notice", () => {
  const box = { id: "k", nameKo: "K", price: 4.5, stock: 0, packStep: 5, mixMatch: true, variants: [{ label: "A", price: 4.5, stock: 7 }, { label: "B", price: 4.5, stock: 20 }] };
  const go = items => planReorder(items, [box], [], cartLineOf);
  const cut = go([{ id: "k", qty: 10, variant: "A" }]);
  assert.deepEqual(cut.notices.map(n => [n.kind, n.step, n.qty]), [["reduced", undefined, 7], ["pack", 5, 7]]);
  assert.deepEqual(go([{ id: "k", qty: 5, variant: "B" }]).notices, []);
});
