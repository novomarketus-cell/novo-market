import { test } from "node:test";
import assert from "node:assert/strict";
import { listProducts, moveItem, draftText, isDirtyDraft, draftKey, draftedIds, pruneDrafts, stockSummary } from "../src/admin/productList.js";

const P = [
  { id: "b", nameKo: "나", order: 2, price: 5, stock: 1, category: "x", brand: "Alpha" },
  { id: "a", nameKo: "가", order: 1, price: 9, stock: 7, category: "y", sale: true, salePrice: 3 },
  { id: "c", nameKo: "다", price: 4, stock: 0, category: "x" },
  { id: "z", nameKo: "보관", order: 0, archived: true, price: 1, stock: 1 },
];
const ids = l => l.map(p => p.id);

test("list: saved order, products without a number last, archived kept apart", () => {
  assert.deepEqual(ids(listProducts(P)), ["a", "b", "c"]);
  assert.deepEqual(ids(listProducts(P, { archived: true })), ["z"]);
});

test("list: search by name or brand, category, and the other sorts (price uses the sale price)", () => {
  assert.deepEqual(ids(listProducts(P, { q: "alp" })), ["b"]);
  assert.deepEqual(ids(listProducts(P, { category: "x" })), ["b", "c"]);
  assert.deepEqual(ids(listProducts(P, { sort: "price" })), ["a", "c", "b"]);
  assert.deepEqual(ids(listProducts(P, { sort: "stockDesc" })), ["a", "b", "c"]);
});

test("move: up, down, to the top; out of range and no-op give null", () => {
  assert.deepEqual(moveItem(["a", "b", "c"], 2, 1), ["a", "c", "b"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.equal(moveItem(["a", "b"], 0, -1), null);
  assert.equal(moveItem(["a", "b"], 1, 2), null);
  assert.equal(moveItem(["a", "b"], 1, 1), null);
});

test("draft: typed text survives, but a changed stored value wins over an old draft", () => {
  const d = { base: "15", text: "16" };
  assert.equal(draftText(d, "15"), "16");
  assert.equal(draftText(d, "17"), "17");
  assert.equal(draftText(undefined, "15"), "15");
  assert.equal(isDirtyDraft(d, "15"), true);
  assert.equal(isDirtyDraft(d, "16"), false);
});

test("draft: saved or outdated drafts are dropped, live ones stay", () => {
  const products = [{ id: "p1", price: 15, stock: 3 }, { id: "p2", variants: [{ label: "소", stock: 2 }] }];
  const live = { base: "15", text: "16" };
  const drafts = { [draftKey("p1", "price")]: live, [draftKey("p2", "stock", "소")]: { base: "9", text: "1" }, [draftKey("gone", "price")]: live };
  assert.deepEqual(pruneDrafts(products, drafts), { [draftKey("p1", "price")]: live });
  assert.deepEqual([...draftedIds(pruneDrafts(products, drafts))], ["p1"]);
  const clean = { [draftKey("p1", "price")]: live };
  assert.equal(pruneDrafts(products, clean), clean);
  assert.equal(pruneDrafts([], drafts), drafts); // products not loaded yet
});

test("stock line: a plain product, and options added up with the sold-out ones counted", () => {
  assert.deepEqual(stockSummary({ stock: 3 }), { total: 3, options: 0, out: 0, low: 1 });
  assert.deepEqual(stockSummary({ stock: 0, variants: [{ label: "a", stock: 9 }, { label: "b", stock: 0 }] }), { total: 9, options: 2, out: 1, low: 0 });
});
