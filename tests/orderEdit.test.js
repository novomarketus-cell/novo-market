import { test } from "node:test";
import assert from "node:assert/strict";
import { lineKey, editLinesOf, capOf, setLineQty, addOne, sameLines, editFailKind } from "../src/orderEdit.js";

const prods = [
  { id: "a", stock: 5, price: 10 },
  { id: "b", stock: 3, price: 4, variants: [{ label: "Pea", price: 4, stock: 2 }, { label: "Beet", price: 4, stock: 0 }, { label: "Plum", stock: 9 }] },
];
const items = [{ id: "a", name: "A", price: 10, qty: 2 }, { id: "b", name: "B (Pea)", price: 4, qty: 1, variant: "Pea" }];

test("editLinesOf keeps only id, qty and the flavor", () => {
  assert.deepEqual(editLinesOf(items), [{ id: "a", qty: 2 }, { id: "b", qty: 1, variant: "Pea" }]);
});

test("capOf is what is on the shelf plus what this order already holds", () => {
  assert.equal(capOf(prods, { id: "a" }, items), 7);
  assert.equal(capOf(prods, { id: "b", variant: "Pea" }, items), 3);
  assert.equal(capOf(prods, { id: "b", variant: "Beet" }, items), 0);
  assert.equal(capOf(prods, { id: "zzz" }, items), 0);
  assert.equal(capOf(prods, { id: "a" }, []), 5);
});

test("setLineQty changes one line and removes it at zero", () => {
  const lines = editLinesOf(items);
  assert.deepEqual(setLineQty(lines, lineKey(lines[0]), 4)[0].qty, 4);
  assert.equal(setLineQty(lines, lineKey(lines[0]), 0).length, 1);
  assert.equal(setLineQty(lines, "nope", 3).length, 2);
});

test("addOne raises an existing line, adds a new one, and stops at the cap or at an option without a price", () => {
  const lines = editLinesOf(items);
  let r = addOne(lines, prods, prods[0], null, items);
  assert.equal(r.lines.find(l => l.id === "a").qty, 3);
  r = addOne(lines, prods, prods[1], prods[1].variants[0], items);
  assert.equal(r.lines.find(l => l.variant === "Pea").qty, 2);
  r = addOne(lines, prods, prods[1], prods[1].variants[0], [{ id: "b", variant: "Pea", qty: 0 }]);
  assert.equal(r.reason, undefined);
  const full = [{ id: "a", qty: 7 }];
  r = addOne(full, prods, prods[0], null, items);
  assert.equal(r.reason, "sold_out"); assert.deepEqual(r.lines, full);
  r = addOne(lines, prods, prods[1], prods[1].variants[1], items);
  assert.equal(r.reason, "sold_out");
  r = addOne(lines, prods, prods[1], prods[1].variants[2], items);
  assert.equal(r.reason, "no_price"); assert.deepEqual(r.lines, lines);
  r = addOne([], prods, prods[1], prods[1].variants[0], items);
  assert.deepEqual(r.lines, [{ id: "b", qty: 1, variant: "Pea" }]);
});

test("sameLines ignores order", () => {
  const a = editLinesOf(items);
  assert.ok(sameLines(a, [...a].reverse()));
  assert.ok(!sameLines(a, setLineQty(a, lineKey(a[0]), 3)));
  assert.ok(!sameLines(a, a.slice(1)));
});

test("editFailKind sorts server answers into the messages we have", () => {
  const E = (code, detail) => ({ code, detail });
  for (const c of ["out_of_stock", "total_changed", "not_editable", "not_cancellable", "needs_review", "network", "rate_limited", "min_qty", "pack_step", "unknown_product"]) assert.equal(editFailKind(E(c)), c);
  assert.equal(editFailKind(E("unknown_variant")), "unknown_product");
  assert.equal(editFailKind(E("not_found")), "not_found");
  assert.equal(editFailKind(E("bad_qty")), "needs_review");
  assert.equal(editFailKind(E("price_zero")), "unknown_product");
  assert.equal(editFailKind(E("unpriced_option")), "unknown_product");
  assert.equal(editFailKind(E("whatever")), "generic");
  assert.equal(editFailKind(null), "generic");
});

test("addOne adds one pack at a time for a pack-size product without options", () => {
  const box = { id: "k", stock: 12, price: 4, packStep: 5 };
  const one = addOne([], [box], box, null, []);
  assert.deepEqual(one.lines, [{ id: "k", qty: 5 }]);
  const two = addOne(one.lines, [box], box, null, []);
  assert.deepEqual(two.lines, [{ id: "k", qty: 10 }]);
  assert.equal(addOne(two.lines, [box], box, null, []).reason, "sold_out", "a third pack is more than the 12 on the shelf");
});

test("addOne stays one at a time for a pack-size product with options (the total is checked as a whole)", () => {
  const mix = { id: "m", stock: 0, packStep: 5, mixMatch: true, variants: [{ label: "A", price: 4, stock: 9 }] };
  assert.deepEqual(addOne([], [mix], mix, mix.variants[0], []).lines, [{ id: "m", qty: 1, variant: "A" }]);
});
