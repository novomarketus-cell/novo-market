import { test } from "node:test";
import assert from "node:assert/strict";
import { ALLERGENS, ageLabel, ageBadge, normalizeAge, toProductInfoFields, fromProductDoc, productInfo, hasProductInfo } from "../src/productInfo.js";

test("allergen list has 20 unique keys, with sesame added to the Korean 19", () => {
  assert.equal(ALLERGENS.length, 20);
  assert.equal(new Set(ALLERGENS.map(a => a.key)).size, 20);
  assert.ok(ALLERGENS.every(a => a.ko && a.en));
  assert.equal(ALLERGENS.at(-1).key, "sesame");
});

test("age labels", () => {
  assert.equal(ageLabel(6, "ko"), "6개월부터");
  assert.equal(ageLabel(6, "en"), "From 6 months");
  assert.equal(ageLabel(0, "ko"), "0개월부터");
  assert.equal(ageBadge(6, "ko"), "6개월+");
  assert.equal(ageBadge(6, "en"), "6m+");
  for (const bad of [undefined, null, "", "abc", -1, 37, 2.5]) { assert.equal(ageLabel(bad, "ko"), ""); assert.equal(normalizeAge(bad), null); }
  assert.equal(normalizeAge("12"), 12);
});

test("a product without allergens is NOT 'none': no allergen line at all", () => {
  const info = productInfo({ ageMonths: 6 }, "ko");
  assert.equal(info.allergens, null);
  for (const p of [{}, { allergens: undefined }, { allergens: null }, { allergens: "milk" }]) assert.equal(productInfo(p, "ko"), null);
});

test("an empty array means 'none' and is shown as an empty list, not as missing", () => {
  const info = productInfo({ allergens: [] }, "ko");
  assert.deepEqual(info.allergens, []);
  assert.equal(hasProductInfo({ allergens: [] }), true);
  assert.notDeepEqual(productInfo({ allergens: [] }, "en"), productInfo({}, "en"));
});

test("allergen names come in both languages and ignore unknown keys", () => {
  assert.deepEqual(productInfo({ allergens: ["milk", "bogus", "eggs"] }, "ko").allergens, ["알류", "우유"]);
  assert.deepEqual(productInfo({ allergens: ["milk", "eggs"] }, "en").allergens, ["Eggs", "Milk"]);
});

test("English falls back to Korean text; Korean does not use English", () => {
  const p = { ingredientsKo: "쌀", storageEn: "Keep frozen", allergenNoteKo: "땅콩 시설" };
  const en = productInfo(p, "en");
  assert.equal(en.ingredients, "쌀"); assert.equal(en.allergenNote, "땅콩 시설"); assert.equal(en.storage, "Keep frozen");
  assert.equal(productInfo(p, "ko").storage, "");
});

test("blank text shows nothing", () => {
  assert.equal(productInfo({ ingredientsKo: "  ", storageEn: "" }, "en"), null);
  assert.equal(hasProductInfo({ ageMonths: null }), false);
});

test("form -> fields: nothing entered clears everything (no 'none')", () => {
  const f = toProductInfoFields({});
  assert.deepEqual(f, { ageMonths: null, ingredientsKo: "", ingredientsEn: "", allergens: null, allergenNoteKo: "", allergenNoteEn: "", storageKo: "", storageEn: "" });
});

test("form -> fields: ticked list, 'none' checkbox, and picked wins over none", () => {
  assert.deepEqual(toProductInfoFields({ allergens: ["soy", "milk", "bogus"] }).allergens, ["milk", "soy"]);
  assert.deepEqual(toProductInfoFields({ allergenNone: true }).allergens, []);
  assert.deepEqual(toProductInfoFields({ allergens: ["soy"], allergenNone: true }).allergens, ["soy"]);
  assert.equal(toProductInfoFields({ ageMonths: "6" }).ageMonths, 6);
  assert.equal(toProductInfoFields({ ageMonths: "" }).ageMonths, null);
  assert.equal(toProductInfoFields({ storageKo: "  냉동  " }).storageKo, "냉동");
});

test("saving then reading back keeps 'not entered' and 'none' apart", () => {
  assert.equal(fromProductDoc({}).allergenNone, false);
  assert.equal(fromProductDoc({ allergens: null }).allergenNone, false);
  assert.equal(fromProductDoc({ allergens: [] }).allergenNone, true);
  assert.deepEqual(fromProductDoc(toProductInfoFields({ allergenNone: true })).allergens, []);
  assert.equal(fromProductDoc(toProductInfoFields({ ageMonths: 9 })).ageMonths, "9");
});
