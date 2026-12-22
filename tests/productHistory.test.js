// Pure planners for product change history: what a save records, and when a change may be taken back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planSave, planRevert } from "../server/productHistory.js";

const product = (over = {}) => ({ nameKo: "국수", nameEn: "Noodles", price: 10, salePrice: 0, sale: false, active: true, stock: 7, tiered: [], variants: [], ...over });
const flavors = [{ label: "A", price: 5, stock: 3 }, { label: "B", price: 6, stock: 4 }];

test("save: only the fields that differ are written and recorded", () => {
  const r = planSave(product(), { price: 12, nameKo: "국수", sale: false, tiered: [] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.fields, { price: { before: 10, after: 12 } });
  assert.deepEqual(r.updates, { price: 12 });
  assert.deepEqual(r.absent, []);
});

test("save: nothing different means nothing to write", () => {
  const r = planSave(product(), { price: 10, nameEn: "Noodles", active: true });
  assert.deepEqual([r.ok, r.fields, r.updates], [true, {}, {}]);
  assert.deepEqual(planSave(product(), {}).fields, {});
});

test("save: a field the old document never had equals the form's empty value", () => {
  const { salePrice, sale, active, tiered, variants, ...legacy } = product();
  const r = planSave(legacy, {
    salePrice: 0, sale: false, active: true, archived: false, mixMatch: false, minQty: 0, packStep: 0,
    brand: "", descKo: "", descEn: "", image: "📦", tags: [], relatedIds: [], media: [], tiered: [], variants: [],
    ageMonths: null, allergens: null, ingredientsKo: "",
  });
  assert.deepEqual(r.fields, {});
});

test("save: a new value for a missing field is recorded as before null and marked absent", () => {
  const r = planSave(product(), { descKo: "부드러워요", allergens: [] });
  assert.deepEqual(r.fields, { descKo: { before: null, after: "부드러워요" }, allergens: { before: null, after: [] } });
  assert.deepEqual(r.absent.sort(), ["allergens", "descKo"]);
});

test("save: stock in the patch is ignored, at the top and inside existing options", () => {
  const r = planSave(product({ variants: flavors }), { stock: 999, variants: [{ label: "A", price: 5, stock: 100 }, { label: "B", price: 6 }] });
  assert.deepEqual([r.fields, r.updates], [{}, {}]);
});

test("save: an option change keeps each option's current stock and records no stock", () => {
  const r = planSave(product({ variants: flavors }), { variants: [{ label: "A", price: 5.5, stock: 100 }, { label: "B", price: 6, stock: 100 }] });
  assert.deepEqual(r.updates.variants, [{ label: "A", price: 5.5, stock: 3 }, { label: "B", price: 6, stock: 4 }]);
  assert.deepEqual(r.fields.variants, {
    before: [{ label: "A", price: 5 }, { label: "B", price: 6 }],
    after: [{ label: "A", price: 5.5 }, { label: "B", price: 6 }],
  });
});

test("save: a new option starts with the typed stock, 0 when none was typed", () => {
  const r = planSave(product({ variants: flavors }), { variants: [...flavors, { label: "C", price: 7, stock: 9 }, { label: "D", price: 7 }] });
  assert.deepEqual(r.updates.variants.map(v => v.stock), [3, 4, 9, 0]);
});

test("save: unknown fields are refused, also the ones an admin page must never put on a product", () => {
  for (const key of ["order", "id", "updatedBy", "adminNote", "__proto__x"])
    assert.deepEqual(planSave(product(), { [key]: 1 }), { ok: false, code: "bad_input", detail: { field: key } }, key);
  for (const patch of [null, undefined, [], "x", 3]) assert.equal(planSave(product(), patch).code, "bad_input");
});

test("save: extra keys inside options, tiers, tags and photos are dropped", () => {
  const r = planSave(product(), {
    tiered: [{ qty: 5, price: 9, by: "me" }], tags: [{ label: "무염", color: "#fff", textColor: "#000", by: "me" }],
    media: [{ type: "image", url: "https://example.test/a.jpg", alt: "a", by: "me", x: 10, y: 20, zoom: 2, fit: "cover" }],
    variants: [{ label: "A", price: 5, salePrice: 4, stock: 1, by: "me" }],
  });
  assert.equal(r.ok, true);
  assert.doesNotMatch(JSON.stringify(r.updates), /"by"/);
  assert.deepEqual(r.updates.variants, [{ label: "A", price: 5, salePrice: 4, stock: 1 }]);
  assert.deepEqual(r.updates.media, [{ type: "image", url: "https://example.test/a.jpg", alt: "a", x: 10, y: 20, zoom: 2, fit: "cover" }]);
});

test("save: bad numbers, lengths and shapes are refused and name the field", () => {
  const bad = {
    price: [-1, "12", NaN, Infinity, 100001, null], salePrice: [-1, "1"], sale: ["true", 1], active: [0, "false"], archived: ["yes"], mixMatch: [1],
    minQty: [-1, "5", 100001], packStep: [-1, "5"], nameKo: ["", "  ", "x".repeat(201), 5, null], nameEn: [""], brand: ["x".repeat(101), 1],
    category: ["", "x".repeat(101)], image: ["x".repeat(501)], descKo: ["x".repeat(5001), 5], descEn: ["x".repeat(5001)],
    ingredientsKo: ["x".repeat(5001)], ingredientsEn: [1], allergenNoteKo: ["x".repeat(501)], allergenNoteEn: ["x".repeat(501)],
    storageKo: ["x".repeat(501)], storageEn: ["x".repeat(501)], ageMonths: [37, -1, 1.5, "6"], allergens: ["soy", ["unicorn"], [1]],
    tiered: ["x", [{ qty: 0, price: 1 }], [{ qty: 5, price: 0 }], [{ qty: 5, price: "1" }], [null], Array(21).fill({ qty: 1, price: 1 })],
    variants: ["x", [{ label: "", price: 1 }], [{ label: "A", price: 0 }], [{ label: "A", price: "1" }], [{ label: "A", price: 1, salePrice: -1 }],
      [{ label: "A", price: 1 }, { label: "A", price: 2 }], [{ label: "Z", price: 1, stock: -1 }], [{ label: "Z", price: 1, stock: 1.5 }], Array(51).fill(0).map((_, i) => ({ label: "v" + i, price: 1 }))],
    tags: ["x", [{ label: "" }], [{ label: "x".repeat(61) }], [{ label: "a", color: 5 }], Array(31).fill({ label: "a" })],
    relatedIds: ["p1", [""], ["a/b"], [1], Array(9).fill("p")],
    media: ["x", [{ type: "audio", url: "https://x" }], [{ type: "image", url: "" }], [{ type: "image", url: "data:image/png;base64,AA" }], [{ type: "image", url: "u".repeat(2001) }],
      [{ type: "image", url: "https://x", x: 101 }], [{ type: "image", url: "https://x", zoom: 9 }], [{ type: "image", url: "https://x", fit: "stretch" }], Array(21).fill({ type: "image", url: "https://x" })],
  };
  for (const [field, values] of Object.entries(bad))
    for (const value of values) assert.deepEqual(planSave(product(), { [field]: value }), { ok: false, code: "bad_input", detail: { field } }, `${field}: ${JSON.stringify(value)}`);
});

test("save: an old invalid value that the form sends back unchanged does not block the save", () => {
  const old = product({ descKo: "x".repeat(9000), variants: [{ label: "A", price: 0, stock: 2 }], media: [{ type: "image", url: "data:image/svg+xml,a" }] });
  const r = planSave(old, { price: 11, descKo: old.descKo, variants: [{ label: "A", price: 0 }], media: old.media });
  assert.deepEqual(Object.keys(r.fields), ["price"]);
});

const record = (fields, over = {}) => ({ fields, absent: [], revertedAt: null, ...over });

test("revert: allowed while every changed field still has the recorded new value", () => {
  const r = planRevert(product({ price: 12, stock: 1 }), record({ price: { before: 10, after: 12 } }));
  assert.deepEqual(r, { ok: true, updates: { price: 10 }, remove: [], fields: { price: { before: 12, after: 10 } }, absent: [] });
});

test("revert: refused when one of the fields changed since, naming it", () => {
  const rec = record({ price: { before: 10, after: 12 }, nameKo: { before: "면", after: "국수" } });
  assert.deepEqual(planRevert(product({ price: 13 }), rec), { ok: false, code: "changed_since", detail: { fields: ["price"] } });
});

test("revert: refused when already taken back", () => {
  assert.equal(planRevert(product({ price: 12 }), record({ price: { before: 10, after: 12 } }, { revertedAt: 5 })).code, "already_reverted");
});

test("revert: a field that did not exist before is removed again", () => {
  const r = planRevert(product({ descKo: "새 설명" }), record({ descKo: { before: null, after: "새 설명" } }, { absent: ["descKo"] }));
  assert.deepEqual([r.ok, r.updates, r.remove], [true, {}, ["descKo"]]);
});

test("revert: options get their old values and keep today's stock; a sale in between does not block it", () => {
  const rec = record({ variants: { before: [{ label: "A", price: 5 }, { label: "B", price: 6 }], after: [{ label: "A", price: 8 }, { label: "B", price: 6 }] } });
  const r = planRevert(product({ variants: [{ label: "A", price: 8, stock: 1 }, { label: "B", price: 6, stock: 0 }] }), rec);
  assert.deepEqual(r.updates.variants, [{ label: "A", price: 5, stock: 1 }, { label: "B", price: 6, stock: 0 }]);
});

test("revert: an option that had been removed comes back with stock 0", () => {
  const rec = record({ variants: { before: [{ label: "A", price: 5 }, { label: "B", price: 6 }], after: [{ label: "A", price: 5 }] } });
  const r = planRevert(product({ variants: [{ label: "A", price: 5, stock: 2 }] }), rec);
  assert.deepEqual(r.updates.variants, [{ label: "A", price: 5, stock: 2 }, { label: "B", price: 6, stock: 0 }]);
});
