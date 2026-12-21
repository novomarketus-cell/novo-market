import { test } from "node:test";
import assert from "node:assert/strict";
import { computeTotals, promoSnapshot } from "../src/totals.js";

const noodle = { nameKo: "아이국수", nameEn: "Kids Noodle", price: 9, minQty: 2, mixMatch: true,
  tiered: [{ qty: 3, price: 8 }, { qty: 5, price: 7.6 }, { qty: 6, price: 7.5 }],
  variants: [{ label: "A", price: 9, stock: 5 }, { label: "B", price: 9, stock: 5 }] };
const puff = { nameKo: "퍼프", nameEn: "Puff", price: 20, stock: 10, variants: [] };
const opt = { nameKo: "옵션", nameEn: "Opt", price: 10, variants: [{ label: "P", price: 10, stock: 5 }, { label: "U", price: "", stock: 5 }] };
const free = { nameKo: "문의", nameEn: "Ask", price: 0, stock: 5 };
const products = { noodle, puff, opt, free, off: { ...puff, active: false } };
const ca = "92618";
const pct = (value, minOrder = 0) => ({ code: "TEN", type: "percent", value, minOrder });
const run = o => computeTotals({ products, deliveryMethod: "delivery", zip: ca, ...o });

test("percent coupon value 10 takes 10%", () => {
  const r = run({ lines: [{ id: "puff", qty: 5 }], promo: pct(10) });
  assert.equal(r.ok, true);
  assert.equal(r.subtotal, 100); assert.equal(r.discount, 10); assert.equal(r.shipping, 9); assert.equal(r.total, 99);
  assert.equal(r.shipKnown, true);
});

test("fixed coupon is capped at the subtotal", () => {
  const r = run({ lines: [{ id: "puff", qty: 1 }], promo: { code: "F", type: "fixed", value: 50 }, deliveryMethod: "irvine", zip: "" });
  assert.equal(r.discount, 20); assert.equal(r.total, 0);
});

test("coupon below its minimum order is refused", () => {
  const r = run({ lines: [{ id: "puff", qty: 5 }], promo: pct(10, 150) });
  assert.deepEqual(r, { ok: false, code: "promo_min_order", detail: { minOrder: 150 } });
});

test("irvine and buena_park never pay shipping", () => {
  for (const m of ["irvine", "buena_park"]) {
    const r = run({ lines: [{ id: "puff", qty: 1 }], deliveryMethod: m, zip: "" });
    assert.equal(r.shipping, 0); assert.equal(r.shipKnown, true); assert.equal(r.total, 20);
  }
});

test("free shipping is judged after the discount", () => {
  const a = run({ lines: [{ id: "puff", qty: 8 }], promo: pct(10) });
  assert.equal(a.shipping, 9); assert.equal(a.total, 153);
  const b = run({ lines: [{ id: "puff", qty: 8 }] });
  assert.equal(b.shipping, 0); assert.equal(b.total, 160);
});

test("flavors of a mix-and-match product share a tier", () => {
  const r = run({ lines: [{ id: "noodle", variant: "A", qty: 2 }, { id: "noodle", variant: "B", qty: 1 }] });
  assert.equal(r.items[0].price, 8); assert.equal(r.items[1].price, 8); assert.equal(r.subtotal, 24);
  assert.equal(r.items[0].name, "아이국수 (A)");
  assert.deepEqual(r.items[0], { id: "noodle", name: "아이국수 (A)", price: 8, qty: 2, variant: "A" });
});

test("minimum quantity blocks a new order", () => {
  assert.deepEqual(run({ lines: [{ id: "noodle", variant: "A", qty: 1 }] }), { ok: false, code: "min_qty", detail: { id: "noodle", minQty: 2 } });
});

test("an edit that leaves a short product alone is allowed", () => {
  const r = run({ prevLines: [{ id: "noodle", variant: "A", qty: 1 }], lines: [{ id: "noodle", variant: "A", qty: 1 }, { id: "puff", qty: 1 }] });
  assert.equal(r.ok, true);
});

test("bad lines are named", () => {
  const code = lines => run({ lines }).code;
  assert.equal(code([]), "empty");
  assert.equal(code([{ id: "puff", qty: 0 }]), "bad_qty");
  assert.equal(code([{ id: "puff", qty: 1.5 }]), "bad_qty");
  assert.equal(code([{ id: "puff", qty: 1000 }]), "bad_qty");
  assert.equal(code([{ id: "gone", qty: 1 }]), "unknown_product");
  assert.equal(code([{ id: "off", qty: 1 }]), "unknown_product");
  assert.equal(code([{ id: "noodle", qty: 2 }]), "unknown_variant");
  assert.equal(code([{ id: "noodle", variant: "Z", qty: 2 }]), "unknown_variant");
  assert.equal(code([{ id: "puff", variant: "A", qty: 1 }]), "unknown_variant");
});

test("unpriced option and zero price are refused", () => {
  assert.deepEqual(run({ lines: [{ id: "opt", variant: "U", qty: 1 }] }), { ok: false, code: "unpriced_option", detail: { id: "opt", variant: "U" } });
  assert.deepEqual(run({ lines: [{ id: "free", qty: 1 }] }), { ok: false, code: "price_zero", detail: { id: "free", variant: null } });
  assert.equal(run({ lines: [{ id: "opt", variant: "P", qty: 1 }] }).ok, true);
});

test("shipKnown is false for delivery without a zip under the free-shipping line", () => {
  const r = run({ lines: [{ id: "puff", qty: 1 }], zip: "" });
  assert.equal(r.shipKnown, false); assert.equal(r.shipping, 0); assert.equal(r.total, 20);
  assert.equal(run({ lines: [{ id: "puff", qty: 1 }], zip: "92" }).shipKnown, false);
  const over = run({ lines: [{ id: "puff", qty: 8 }], zip: "" });
  assert.equal(over.shipKnown, true); assert.equal(over.shipping, 0);
});

test("a given ship rate replaces the ZIP lookup", () => {
  const a = run({ lines: [{ id: "puff", qty: 1 }], zip: "", shipRate: 11 });
  assert.equal(a.shipping, 11); assert.equal(a.total, 31); assert.equal(a.shipKnown, true);
  assert.equal(run({ lines: [{ id: "puff", qty: 8 }], zip: "", shipRate: 11 }).shipping, 0);
});

test("english names", () => {
  assert.equal(run({ lines: [{ id: "puff", qty: 1 }], lang: "en" }).items[0].name, "Puff");
});

test("cents add up without float drift", () => {
  const p = { nameKo: "x", price: 0.1, stock: 99 };
  const r = computeTotals({ products: { p }, lines: [{ id: "p", qty: 3 }], deliveryMethod: "buena_park" });
  assert.equal(r.subtotal, 0.3); assert.equal(r.total, 0.3);
});

test("products may be given as an array with ids", () => {
  const r = computeTotals({ products: [{ id: "puff", ...puff }], lines: [{ id: "puff", qty: 2 }], deliveryMethod: "buena_park" });
  assert.equal(r.total, 40);
});

test("promoSnapshot keeps code, type, value and minOrder only", () => {
  assert.deepEqual(promoSnapshot({ code: "TEN", type: "percent", value: 10, minOrder: 50, active: true, uses: 3 }), { code: "TEN", type: "percent", value: 10, minOrder: 50 });
  assert.deepEqual(promoSnapshot({ code: "F", type: "fixed", value: "5" }), { code: "F", type: "fixed", value: 5, minOrder: 0 });
  assert.equal(promoSnapshot(null), null);
});

test("free shipping starts at exactly $150.00 after the discount", () => {
  const fixed = value => ({ code: "F", type: "fixed", value, minOrder: 0 });
  const at = run({ lines: [{ id: "puff", qty: 8 }], promo: fixed(10) });   // 160 - 10 = 150.00
  assert.equal(at.shipping, 0); assert.equal(at.total, 150);
  const under = run({ lines: [{ id: "puff", qty: 8 }], promo: fixed(10.01) }); // 149.99
  assert.equal(under.shipping, 9); assert.equal(under.total, 158.99);
});

test("a percent coupon rounds a half cent up, in whole cents", () => {
  const cheap = { nameKo: "c", price: 9.95, stock: 9, variants: [] };
  const r = computeTotals({ products: { cheap }, lines: [{ id: "cheap", qty: 1 }], promo: pct(10), deliveryMethod: "buena_park" });
  assert.equal(r.subtotal, 9.95); assert.equal(r.discount, 1); assert.equal(r.total, 8.95);
});

test("products without options keep working when variants is an empty array", () => {
  assert.deepEqual(puff.variants, []);
  const r = run({ lines: [{ id: "puff", qty: 2 }] });
  assert.equal(r.ok, true); assert.equal(r.subtotal, 40);
  assert.deepEqual(r.items[0], { id: "puff", name: "퍼프", price: 20, qty: 2 });
  assert.equal(run({ lines: [{ id: "puff", variant: "A", qty: 1 }] }).code, "unknown_variant");
});

const box = { nameKo: "덮밥", nameEn: "Bowl", price: 4.5, minQty: 5, packStep: 5, mixMatch: true,
  tiered: [{ qty: 10, price: 4 }],
  variants: [{ label: "A", price: 4.5, stock: 20 }, { label: "B", price: 4.5, stock: 20 }, { label: "C", price: 4.5, stock: 20 }] };
const runBox = o => computeTotals({ products: { box, puff }, deliveryMethod: "buena_park", ...o });

test("pack size: 5, 10 and 15 packs go through, flavors counted together", () => {
  assert.equal(runBox({ lines: [{ id: "box", variant: "A", qty: 2 }, { id: "box", variant: "B", qty: 3 }] }).subtotal, 22.5);
  assert.equal(runBox({ lines: [{ id: "box", variant: "A", qty: 4 }, { id: "box", variant: "B", qty: 3 }, { id: "box", variant: "C", qty: 3 }] }).subtotal, 40);
  assert.equal(runBox({ lines: [{ id: "box", variant: "A", qty: 15 }] }).subtotal, 60);
});

test("pack size: 7 or 9 packs are refused and the answer names the quantity", () => {
  assert.deepEqual(runBox({ lines: [{ id: "box", variant: "A", qty: 4 }, { id: "box", variant: "B", qty: 3 }] }), { ok: false, code: "pack_step", detail: { id: "box", packStep: 5, qty: 7 } });
  assert.equal(runBox({ lines: [{ id: "box", variant: "A", qty: 9 }] }).code, "pack_step");
  assert.equal(runBox({ lines: [{ id: "box", variant: "A", qty: 11 }] }).code, "pack_step");
});

test("pack size: below the minimum is still min_qty, and other products are not affected", () => {
  assert.equal(runBox({ lines: [{ id: "box", variant: "A", qty: 3 }] }).code, "min_qty");
  assert.equal(runBox({ lines: [{ id: "box", variant: "A", qty: 5 }, { id: "puff", qty: 3 }] }).ok, true);
});

test("pack size: a product without packStep behaves as before", () => {
  const free2 = { ...box, packStep: 0, minQty: 0 };
  assert.equal(computeTotals({ products: { box: free2 }, lines: [{ id: "box", variant: "A", qty: 7 }], deliveryMethod: "buena_park" }).ok, true);
});

test("pack size: an edit is only checked when it changes that product's quantity", () => {
  const old = [{ id: "box", variant: "A", qty: 7 }];
  assert.equal(runBox({ prevLines: old, lines: [...old, { id: "puff", qty: 1 }] }).ok, true);
  assert.equal(runBox({ prevLines: old, lines: [{ id: "box", variant: "A", qty: 8 }] }).code, "pack_step");
  assert.equal(runBox({ prevLines: old, lines: [{ id: "box", variant: "A", qty: 10 }] }).ok, true);
});
