import { test } from "node:test";
import assert from "node:assert/strict";
import { saleOn, salePercent, isSoldOut } from "../src/badges.js";

test("sale shows only with the switch on and a sale price between 0 and the regular price", () => {
  assert.equal(saleOn({ price: 10, sale: true, salePrice: 8 }), true);
  assert.equal(salePercent({ price: 10, sale: true, salePrice: 8 }), 20);
  assert.equal(saleOn({ price: 10, sale: false, salePrice: 8 }), false);
  assert.equal(saleOn({ price: 10, sale: true, salePrice: 0 }), false);
  assert.equal(saleOn({ price: 10, sale: true, salePrice: 10 }), false);
  assert.equal(saleOn({ price: 10, sale: true, salePrice: 12 }), false);
  assert.equal(saleOn({ price: 0, sale: true, salePrice: 5 }), false);
  assert.equal(salePercent({ price: 10, sale: true, salePrice: 12 }), 0);
  assert.equal(saleOn(null), false);
});

test("sold out: all flavors at 0, or the product at 0 when it has no flavors", () => {
  assert.equal(isSoldOut({ stock: 0 }), true);
  assert.equal(isSoldOut({ stock: 3 }), false);
  assert.equal(isSoldOut({}), false);
  assert.equal(isSoldOut({ stock: 0, variants: [{ label: "a", stock: 2 }, { label: "b", stock: 0 }] }), false);
  assert.equal(isSoldOut({ stock: 9, variants: [{ label: "a", stock: 0 }, { label: "b", stock: 0 }] }), true);
  assert.equal(isSoldOut({ variants: [{ label: "a" }] }), true);
  assert.equal(isSoldOut(null), false);
});
