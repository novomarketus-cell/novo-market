import { test } from "node:test";
import assert from "node:assert/strict";
import { basePrice, tieredPrice, unitPriceAt, lineUnitPrice, selectedTierQty, fillQty, pickVariant, bundlePrices, isUnpricedOption, hasUnpricedOption, isUnpricedLine } from "../src/pricing.js";

// Fixtures shaped like the live products (아이국수, 당근구마/비트구마, a plain tiered product)
const noodle = { id: "pN", price: 8.5, sale: false, salePrice: 0, mixMatch: true,
  tiered: [{ qty: 3, price: 8 }, { qty: 5, price: 7.6 }, { qty: 6, price: 7.5 }],
  variants: [{ label: "일반맛", price: 8.5, stock: 20 }, { label: "시금치맛", price: 8.5, stock: 20 }, { label: "단호박맛", price: 8.5, stock: 20 }] };
const goguma = { id: "pG", price: 10, tiered: [{ qty: 5, price: 4 }, { qty: 10, price: 3.62 }],
  variants: [{ label: "비트구마 ", price: 4, stock: 9 }, { label: "당근구마", price: 4, stock: 9 }] };
const plain = { id: "pP", price: 15, tiered: [{ qty: 3, price: 13.5 }] };

// cart line (id = cartId, productId) and order line (id = product id, no productId)
const cl = (p, variant, qty) => ({ id: variant ? `${p.id}__${variant}` : p.id, productId: p.id, ...(variant ? { variant } : {}), qty });
const ol = (p, variant, qty) => ({ id: p.id, ...(variant ? { variant } : {}), qty });
const sum = (product, lines) => lines.reduce((s, l) => s + Math.round(lineUnitPrice(product, l, lines) * 100) * l.qty / 100, 0);
const FLAVORS = ["일반맛", "시금치맛", "단호박맛"];
const noodleLines = split => split.map((q, i) => cl(noodle, FLAVORS[i], q));

test("mix 2+1 noodles cost $8 each", () => {
  const lines = noodleLines([2, 1]);
  assert.equal(lineUnitPrice(noodle, lines[0], lines), 8);
  assert.equal(lineUnitPrice(noodle, lines[1], lines), 8);
  assert.equal(sum(noodle, lines), 24);
});

test("noodle totals by box count", () => {
  const cases = [[[1], 8.5], [[1, 1], 17], [[2, 1], 24], [[2, 1, 1], 32], [[2, 2, 1], 38], [[2, 2, 2], 45], [[5], 38], [[6], 45]];
  for (const [split, want] of cases) assert.equal(sum(noodle, noodleLines(split)), want, `split ${split}`);
});

test("dropping below a tier raises the price back", () => {
  assert.equal(sum(noodle, noodleLines([1, 1])), 17);
});

test("order-shaped lines price the same", () => {
  assert.equal(sum(noodle, [ol(noodle, "일반맛", 2), ol(noodle, "시금치맛", 1)]), 24);
});

test("other products do not count toward the noodle tier", () => {
  const lines = [cl(noodle, "일반맛", 2), cl(plain, null, 3)];
  assert.equal(lineUnitPrice(noodle, lines[0], lines), 8.5);
  assert.equal(lineUnitPrice(plain, lines[1], lines), 13.5);
});

test("non-mixMatch variants keep per-flavor tiers", () => {
  const mixed = [cl(goguma, "당근구마", 5), cl(goguma, "비트구마 ", 5)];
  assert.equal(lineUnitPrice(goguma, mixed[0], mixed), 4);
  assert.equal(lineUnitPrice(goguma, mixed[1], mixed), 4);
  const ten = [cl(goguma, "당근구마", 10)];
  assert.equal(lineUnitPrice(goguma, ten[0], ten), 3.62);
});

test("unknown variant label falls back to product price", () => {
  const lines = [cl(goguma, "없는맛", 1)];
  assert.equal(lineUnitPrice(goguma, lines[0], lines), 10);
});

test("sale price below the tier wins", () => {
  assert.equal(unitPriceAt({ price: 10, sale: true, salePrice: 7, tiered: [{ qty: 3, price: 8 }] }, undefined, 3), 7);
});

test("moved helpers behave as before", () => {
  assert.equal(basePrice(plain), 15);
  assert.equal(tieredPrice(plain, 2), 15);
  assert.equal(tieredPrice(plain, 3), 13.5);
});

test("selectedTierQty", () => {
  assert.equal(selectedTierQty(noodle, noodleLines([2, 1]), "단호박맛"), 3);
  const g = [cl(goguma, "당근구마", 4)];
  assert.equal(selectedTierQty(goguma, g, "당근구마"), 4);
  assert.equal(selectedTierQty(goguma, g, "비트구마 "), 0);
  assert.equal(selectedTierQty(plain, [cl(plain, null, 2)]), 2);
  assert.equal(selectedTierQty(plain, []), 0);
});

test("fillQty", () => {
  assert.equal(fillQty(noodle, noodleLines([2]), "시금치맛", 3), 1);
  assert.equal(fillQty(noodle, noodleLines([2]), "시금치맛", 5), 3);
  assert.equal(fillQty(noodle, noodleLines([4]), "시금치맛", 3), 1);
  assert.equal(fillQty(noodle, noodleLines([2, 1]), "시금치맛", 5), 3);
  assert.equal(fillQty(goguma, [cl(goguma, "당근구마", 2)], "당근구마", 5), 5);
  assert.equal(fillQty(plain, [], undefined, 3), 3);
});

test("pickVariant only returns the product's own option", () => {
  // A flavor left over from another product must not count as a selection
  assert.equal(pickVariant(goguma, { label: "일반맛", price: 8.5, stock: 20 }), null);
  assert.equal(pickVariant(plain, { label: "일반맛" }), null);
  assert.equal(pickVariant(noodle, null), null);
  // A matching label returns the product's current option object (fresh stock), not the stale one
  assert.equal(pickVariant(noodle, { label: "시금치맛", stock: 1 }), noodle.variants[1]);
});

test("bundlePrices lists totals from the minimum up to the last tier", () => {
  assert.deepEqual(bundlePrices({ ...noodle, minQty: 2 }), [
    { qty: 2, total: 17 }, { qty: 3, total: 24 }, { qty: 4, total: 32 }, { qty: 5, total: 38 }, { qty: 6, plus: true, unit: 7.5 },
  ]);
  assert.deepEqual(bundlePrices(plain), [{ qty: 1, total: 15 }, { qty: 2, total: 30 }, { qty: 3, plus: true, unit: 13.5 }]);
  assert.deepEqual(bundlePrices({ price: 5 }), []);
});

// A product with some priced and some unpriced options; the rest are the cases that must stay untouched.
const partial = { id: "pX", price: 0, variants: [{ label: "A", price: 5, stock: 3 }, { label: "B", price: 0, stock: 3 }, { label: "C", stock: 3 }, { label: "D", price: "", stock: 3 }, { label: "E", price: "abc", stock: 3 }, { label: "F", price: -1, stock: 3 }, { label: "G", price: "7.5", stock: 3 }] };

test("isUnpricedOption flags only unpriced options of a partly priced product", () => {
  assert.equal(isUnpricedOption(partial, "A"), false);
  assert.equal(isUnpricedOption(partial, "G"), false); // numeric text is a price
  for (const l of ["B", "C", "D", "E", "F"]) assert.equal(isUnpricedOption(partial, l), true, l);
  assert.equal(isUnpricedOption(partial, partial.variants[1]), true); // option object works too
  assert.equal(isUnpricedOption(partial, "nope"), false); // unknown label
  assert.equal(isUnpricedOption(partial, undefined), false);
});

test("isUnpricedOption leaves other products alone", () => {
  const allBlank = { id: "q", price: 9, variants: [{ label: "A" }, { label: "B", price: 0 }] };
  const zeroNoOpts = { id: "z", price: 0 };
  const emptyOpts = { id: "e", price: 0, variants: [] };
  assert.equal(isUnpricedOption(allBlank, "A"), false);
  assert.equal(isUnpricedOption(allBlank, "B"), false);
  assert.equal(isUnpricedOption(zeroNoOpts, "A"), false);
  assert.equal(isUnpricedOption(emptyOpts, "A"), false);
  assert.equal(isUnpricedOption(null, "A"), false);
  for (const p of [noodle, goguma]) for (const v of p.variants) assert.equal(isUnpricedOption(p, v), false);
  assert.equal(isUnpricedOption(goguma, "비트구마 "), false);
});

test("hasUnpricedOption and isUnpricedLine", () => {
  assert.equal(hasUnpricedOption(partial), true);
  assert.equal(hasUnpricedOption(noodle), false);
  assert.equal(hasUnpricedOption(plain), false);
  assert.equal(hasUnpricedOption({ id: "z", price: 0 }), false);
  assert.equal(isUnpricedLine(partial, { id: "pX__B", productId: "pX", variant: "B", qty: 1 }), true);
  assert.equal(isUnpricedLine(partial, { id: "pX__A", productId: "pX", variant: "A", qty: 1 }), false);
  assert.equal(isUnpricedLine(partial, { id: "pX", qty: 1 }), false); // order line without an option
  assert.equal(isUnpricedLine(plain, { id: "pP", qty: 1 }), false);
});

test("the new checks do not change existing price results", () => {
  assert.equal(lineUnitPrice(noodle, { id: "pN", variant: "일반맛", qty: 3 }, [{ id: "pN", variant: "일반맛", qty: 3 }]), 8);
  assert.equal(basePrice({ price: 0 }), 0);
  assert.equal(unitPriceAt(partial, "A", 1), 5);
  assert.equal(unitPriceAt(partial, "B", 1), 0); // unchanged: the guard lives in the page, not in the price math
});

test("bundlePrices lists only pack-size multiples for a pack-size product", () => {
  const box = { price: 4.5, minQty: 5, packStep: 5, mixMatch: true, tiered: [{ qty: 10, price: 4 }] };
  assert.deepEqual(bundlePrices(box), [{ qty: 5, total: 22.5 }, { qty: 10, plus: true, unit: 4 }]);
  assert.deepEqual(bundlePrices({ ...box, minQty: 0 }), [{ qty: 5, total: 22.5 }, { qty: 10, plus: true, unit: 4 }]);
  assert.deepEqual(bundlePrices({ ...box, tiered: [{ qty: 12, price: 4 }] }), [{ qty: 5, total: 22.5 }, { qty: 10, total: 45 }, { qty: 15, plus: true, unit: 4 }]);
  assert.equal(bundlePrices({ ...box, packStep: 0 }).length, 6);
});
