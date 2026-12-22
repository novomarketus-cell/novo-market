import { test } from "node:test";
import assert from "node:assert/strict";
import { quickEdit, infoPatch, INFO_FIELDS, revertWarnings, revertErrorText, shapeStockDelta, changeLines, formatValue, hasOptions, prepTargets } from "../src/admin/productEdit.js";

const p = { id: "p1", nameKo: "소고기가루", price: 14, sale: false, salePrice: 0, active: true, stock: 5 };

test("price: a new number becomes a patch with a before → after line", () => {
  assert.deepEqual(quickEdit(p, "price", "15"), { ok: true, patch: { price: 15 }, line: "소고기가루 가격 $14.00 → $15.00" });
});

test("price: unchanged, blank, text and negative values", () => {
  assert.equal(quickEdit(p, "price", "14.00").same, true);
  assert.match(quickEdit(p, "price", "").error, /입력/);
  assert.match(quickEdit(p, "price", "abc").error, /숫자/);
  assert.match(quickEdit(p, "price", "-1").error, /0 이상/);
});

test("price: 0 is allowed but warns, like the product form", () => {
  const r = quickEdit(p, "price", "0");
  assert.equal(r.ok, true);
  assert.match(r.warn, /가격이 0/);
});

test("price: may not drop to the running sale price or below", () => {
  assert.match(quickEdit({ ...p, sale: true, salePrice: 12 }, "price", "12").error, /세일/);
});

test("sale price: a number turns the sale on, empty turns it off", () => {
  assert.deepEqual(quickEdit(p, "salePrice", "12"), { ok: true, patch: { sale: true, salePrice: 12 }, line: "소고기가루 세일가 없음 → $12.00" });
  assert.deepEqual(quickEdit({ ...p, sale: true, salePrice: 12 }, "salePrice", ""), { ok: true, patch: { sale: false }, line: "소고기가루 세일가 $12.00 → 없음" });
  assert.equal(quickEdit(p, "salePrice", "").same, true);
  assert.equal(quickEdit({ ...p, sale: true, salePrice: 12 }, "salePrice", "12").same, true);
});

test("sale price: must be above 0 and below the price", () => {
  assert.match(quickEdit(p, "salePrice", "0").error, /0보다/);
  assert.match(quickEdit(p, "salePrice", "14").error, /낮아야/);
});

test("on sale switch", () => {
  assert.deepEqual(quickEdit(p, "active", false), { ok: true, patch: { active: false }, line: "소고기가루 판매 중 → 판매 안 함" });
  assert.equal(quickEdit(p, "active", true).same, true);
});

test("stock: whole numbers of 0 or more, per product or option", () => {
  assert.deepEqual(quickEdit(p, "stock", "8"), { ok: true, stock: 8, line: "소고기가루 재고 5개 → 8개" });
  assert.deepEqual(quickEdit({ ...p, variants: [{ label: "30봉", stock: 2 }] }, "stock", "0", "30봉"), { ok: true, stock: 0, line: "소고기가루 (30봉) 재고 2개 → 0개" });
  assert.match(quickEdit(p, "stock", "1.5").error, /정수/);
  assert.match(quickEdit(p, "stock", "-2").error, /0 이상/);
  assert.equal(quickEdit(p, "stock", "5").same, true);
});

test("hasOptions ignores unlabeled rows", () => {
  assert.equal(hasOptions({ variants: [{ label: "" }] }), false);
  assert.equal(hasOptions({ variants: [{ label: "S" }] }), true);
});

test("stock is never an info field; option stock alone is not a change", () => {
  assert.equal(INFO_FIELDS.includes("stock"), false);
  const before = { variants: [{ label: "S", price: 2, stock: 3 }] };
  assert.deepEqual(infoPatch(before, { stock: 9, variants: [{ label: "S", price: 2, stock: 8 }] }), {});
  assert.deepEqual(infoPatch(before, { variants: [{ label: "S", price: 3, stock: 3 }] }), { variants: [{ label: "S", price: 3, stock: 3 }] });
});

test("infoPatch holds only what changed; missing and empty are the same", () => {
  const before = { price: 14, nameKo: "a" };
  const after = { price: 15, nameKo: "a", descKo: "", minQty: 0, sale: false, salePrice: 0, tags: [], tiered: [], active: true, ageMonths: null, allergens: null };
  assert.deepEqual(infoPatch(before, after), { price: 15 });
});

test("infoPatch sees cleared text, allergens 'none' and list edits", () => {
  assert.deepEqual(infoPatch({ descKo: "x", allergens: null, tiered: [{ qty: 3, price: 2 }] }, { descKo: "", allergens: [], tiered: [{ qty: 3, price: 1.5 }] }), { descKo: "", allergens: [], tiered: [{ qty: 3, price: 1.5 }] });
});

test("history values are shown in Korean", () => {
  assert.equal(formatValue("price", 14), "$14.00");
  assert.equal(formatValue("active", false), "판매 안 함");
  assert.equal(formatValue("sale", true), "세일 중");
  assert.equal(formatValue("descKo", ""), "없음");
  assert.equal(formatValue("tiered", [{ qty: 3, price: 2 }]), "3개부터 $2.00");
  assert.equal(formatValue("allergens", []), "알레르기 성분 없음");
  assert.equal(formatValue("variants", [{ label: "S", price: 2 }]), "S $2.00");
  assert.equal(formatValue("media", [{ url: "a" }, { url: "b" }]), "2개");
  assert.equal(formatValue("archived", true), "보관함");
  assert.deepEqual(changeLines({ price: { before: 14, after: 15 } }), [{ field: "price", label: "가격", before: "$14.00", after: "$15.00" }]);
});

test("prepTargets: only confirmed orders start preparing", () => {
  const os = [{ _docId: "a", status: "confirmed" }, { _docId: "b", status: "preparing" }, { _docId: "c", status: "confirmed" }];
  const r = prepTargets(os, ["a", "b"]);
  assert.deepEqual(r.go.map(o => o._docId), ["a"]);
  assert.equal(r.skip, 1);
});

test("undo warns when options come back with 0 stock", () => {
  const removed = { variants: { before: [{ label: "S", price: 1 }, { label: "M", price: 1 }], after: [{ label: "S", price: 1 }] } };
  assert.match(revertWarnings(removed)[0], /M.*0으로/);
  assert.match(revertWarnings({ variants: { before: null, after: [{ label: "S", price: 1 }] } })[0], /상품 재고/);
  assert.deepEqual(revertWarnings({ price: { before: 1, after: 2 } }), []);
  assert.deepEqual(revertWarnings({ variants: { before: [{ label: "S", price: 1 }], after: [{ label: "S", price: 2 }] } }), []);
});

test("changed_since names the fields that moved", () => {
  assert.equal(revertErrorText({ code: "changed_since", detail: { fields: ["price", "descKo"] } }), "그 사이 다른 변경이 있어 되돌릴 수 없어요 (바뀐 항목: 가격, 설명(한국어))");
  assert.equal(revertErrorText({ code: "already_reverted" }), "이미 되돌린 변경이에요");
});

test("stock to move after options are turned on or off", () => {
  assert.equal(shapeStockDelta({ removed: true, typed: 7, initial: 4, live: 2 }), 5);
  assert.equal(shapeStockDelta({ removed: false, typed: 4, initial: 4, live: 2 }), 0);
  assert.equal(shapeStockDelta({ removed: false, typed: 9, initial: 4, live: 2 }), 7);
});
