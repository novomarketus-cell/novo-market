import { test } from "node:test";
import assert from "node:assert/strict";
import { norm, scoreProduct, searchProducts } from "../src/search.js";

const P = [
  { id: "1", nameKo: "소고기가루", nameEn: "Beef Powder", brand: "위드잇", descKo: "부드러운 닭고기 맛" },
  { id: "2", nameKo: "닭고기 죽", nameEn: "Chicken Porridge", brand: "With Eat", descKo: "소고기가루가 들어가요" },
  { id: "3", nameKo: "바나나 퓨레", nameEn: "Banana Puree", brand: "Baby Farm", tags: [{ label: "무첨가" }], ingredientsKo: "땅콩, 우유" },
  { id: "4", nameKo: "소고기 이유식 세트", nameEn: "Beef Meal Set", brand: "Baby Farm" },
  { id: "5", nameKo: "사과 주스", nameEn: "Apple Juice", brand: "Orchard" },
];
const ids = (q, cat = () => "") => searchProducts(P, q, cat).map(p => p.id);

test("spacing, case and hyphens are ignored", () => {
  assert.equal(norm("With-Eat "), "witheat");
  assert.deepEqual(ids("소고기 가루")[0], "1");
  assert.deepEqual(ids("소고기가루")[0], "1");
  assert.deepEqual(ids("witheat"), ["2"]);
  assert.deepEqual(ids("WITH EAT"), ["2"]);
  assert.deepEqual(ids("beef-powder"), ["1"]);
});
test("initial consonants find the name, whole or partial", () => {
  assert.deepEqual(ids("ㅅㄱㄱㄱㄹ"), ["1", "2"]); // the name first, then the description that says it
  assert.deepEqual(ids("ㅅㄱㄱ").slice(0, 2).sort(), ["1", "4"]);
  assert.deepEqual(ids("ㅂㄴㄴ"), ["3"]);
  assert.deepEqual(ids("소ㄱㄱ").slice(0, 2).sort(), ["1", "4"]);
  assert.deepEqual(ids("ㅋㅋㅋ"), []);
});
test("small typos are forgiven", () => {
  assert.deepEqual(ids("소고기가로"), ["1"]);
  assert.deepEqual(ids("banan"), ["3"]); // prefix, found by name contains
  assert.deepEqual(ids("bananna"), ["3"]);
  assert.deepEqual(ids("aple"), ["5"]);
  assert.deepEqual(ids("apxle juxce"), ["5"]); // 10 letters: two wrong letters are still forgiven
  assert.deepEqual(ids("chiken porridge"), ["2"]);
  assert.deepEqual(ids("withet"), ["2"]);
});
test("typo rules stay tight: no match without the first letter, too many wrong letters, or short words", () => {
  assert.deepEqual(ids("xpple"), []);
  assert.deepEqual(ids("apxxe juxxe"), []);
  assert.deepEqual(ids("bat"), []); // 3 letters: exact only
  assert.deepEqual(ids("zzzz"), []);
  assert.deepEqual(ids("소고지"), []); // short Korean: exact only
  assert.deepEqual(ids("pineapple"), []);
});
test("order: name exact/start > name contains > brand/category/tag > description > typo", () => {
  assert.deepEqual(ids("소고기가루"), ["1", "2"]); // name, then the one whose description says it
  assert.deepEqual(ids("소고기"), ["1", "4", "2"]); // names starting with it, then description
  assert.deepEqual(ids("farm"), ["3", "4"]);
  assert.equal(scoreProduct(P[0], "소고기가루"), 0);
  assert.equal(scoreProduct(P[0], "소고기"), 1);
  assert.equal(scoreProduct(P[0], "가루"), 2);
  assert.equal(scoreProduct(P[2], "무첨가"), 3);
  assert.equal(scoreProduct(P[1], "소고기가루"), 4);
  assert.ok(scoreProduct(P[0], "소고기가로") >= 5);
  assert.equal(scoreProduct(P[2], "과일", "과일"), 3);
});
test("a category name matches", () => assert.deepEqual(ids("간식", p => (p.id === "5" ? "간식" : "")), ["5"]));
test("product info fields are not searched", () => { assert.deepEqual(ids("땅콩"), []); assert.deepEqual(ids("peanut"), []); });
test("empty search returns everything in the shop's order", () => { assert.equal(searchProducts(P, "  "), P); assert.equal(ids("-").length, 5); });
test("51 products answer fast", () => {
  const many = Array.from({ length: 51 }, (_, i) => ({ id: String(i), nameKo: `이유식 소고기 ${i}번 상품`, nameEn: `Baby meal beef number ${i}`, brand: "Brand", descKo: "아주 길고 부드러운 설명 ".repeat(20) }));
  const t0 = performance.now(); for (const q of ["소고기가로", "ㅅㄱㄱ", "bef mael", "zzzzzzzzzz"]) searchProducts(many, q);
  assert.ok(performance.now() - t0 < 200, `took ${performance.now() - t0}ms`);
});
