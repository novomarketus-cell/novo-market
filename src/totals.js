// The one function that prices an order: create, edit, add and the browser's previews.
// Pure: no React, no Firebase. Works in cents inside, returns dollars.
import { lineUnitPrice, isUnpricedLine } from "./pricing.js";
import { minShortfall, editShortfall, packMismatch, editPackMismatch, packStepOf } from "./cart.js";
import { shippingFor } from "./shipping.js";

const cents = x => Math.round(Number(x) * 100);
const fail = (code, detail) => (detail === undefined ? { ok: false, code } : { ok: false, code, detail });

// The coupon as an order keeps it: { code, type, value, minOrder } or null.
export const promoSnapshot = promo => {
  if (!promo) return null;
  const value = Number(promo.value);
  const minOrder = Number(promo.minOrder);
  return {
    code: String(promo.code || ""),
    type: promo.type === "percent" ? "percent" : "fixed",
    value: Number.isFinite(value) ? value : 0,
    minOrder: Number.isFinite(minOrder) && minOrder > 0 ? minOrder : 0,
  };
};

// products: { [id]: data } or an array of products with `id`. lines / prevLines: [{ id, variant?, qty }].
// promo: { type: "percent"|"fixed", value, minOrder? } or null; a percent value of 10 means 10%.
// Returns { ok: true, items, subtotal, discount, shipping, shipKnown, total } or { ok: false, code, detail }.
export const computeTotals = ({ products, lines, prevLines = null, promo = null, deliveryMethod, zip = "", shipRate = null, lang = "ko" }) => {
  const byId = Array.isArray(products) ? Object.fromEntries(products.map(p => [p.id, p])) : products || {};
  if (!Array.isArray(lines) || lines.length === 0) return fail("empty");

  const productOf = {};
  for (const line of lines) {
    if (!line || typeof line !== "object") return fail("bad_qty", { id: null });
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 999) return fail("bad_qty", { id: line.id });
  }
  for (const line of lines) {
    const data = Object.prototype.hasOwnProperty.call(byId, line.id) ? byId[line.id] : undefined;
    if (!data || data.active === false) return fail("unknown_product", { id: line.id });
    const p = { ...data, id: line.id };
    productOf[line.id] = p;
    const vs = Array.isArray(p.variants) ? p.variants : [];
    const variant = line.variant || null;
    if (vs.length ? !variant || !vs.some(v => v.label === variant) : !!variant) return fail("unknown_variant", { id: line.id, variant });
  }
  for (const line of lines) {
    const p = productOf[line.id];
    if (isUnpricedLine(p, line)) return fail("unpriced_option", { id: line.id, variant: line.variant });
    if (!(cents(lineUnitPrice(p, line, lines)) > 0)) return fail("price_zero", { id: line.id, variant: line.variant || null });
  }
  for (const p of Object.values(productOf)) {
    const short = prevLines ? editShortfall(p, prevLines, lines) : minShortfall(p, lines);
    if (short > 0) return fail("min_qty", { id: p.id, minQty: Number(p.minQty) });
    const off = prevLines ? editPackMismatch(p, prevLines, lines) : packMismatch(p, lines);
    if (off > 0) return fail("pack_step", { id: p.id, packStep: packStepOf(p), qty: off });
  }

  let subC = 0;
  const items = lines.map(line => {
    const p = productOf[line.id];
    const unitC = cents(lineUnitPrice(p, line, lines));
    subC += unitC * line.qty;
    const nm = lang === "en" ? (p.nameEn || p.nameKo || "") : (p.nameKo || p.nameEn || "");
    return { id: line.id, name: line.variant ? `${nm} (${line.variant})` : nm, price: unitC / 100, qty: line.qty, ...(line.variant ? { variant: line.variant } : {}) };
  });

  const snap = promoSnapshot(promo);
  if (snap && snap.minOrder > 0 && subC < cents(snap.minOrder)) return fail("promo_min_order", { minOrder: snap.minOrder });
  let discC = 0;
  if (snap) discC = snap.type === "percent" ? Math.round(subC * Math.min(Math.max(snap.value, 0), 100) / 100) : cents(snap.value);
  discC = Math.min(Math.max(discC, 0), subC);

  const afterC = subC - discC;
  const ship = shippingFor(deliveryMethod, zip, afterC / 100, shipRate);
  const shipC = cents(ship.shipping);
  return { ok: true, items, subtotal: subC / 100, discount: discC / 100, shipping: shipC / 100, shipKnown: ship.shipKnown, total: (afterC + shipC) / 100 };
};
