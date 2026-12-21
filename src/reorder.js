// "Add these again": turns the lines of a past order into additions to the current cart. Pure functions: no React, no Firebase.
// Prices are never taken from the old order: the cart prices every line from the live product (lineUnitPrice).
// Minimum quantity and mix-and-match are left to the cart's own checks; a pack-size product that ends up off its pack size gets a "pack" notice.
import { unitPriceAt, isUnpricedOption } from "./pricing.js";
import { packMismatch, packStepOf } from "./cart.js";

const pidOf = line => line.productId || line.id;

// Statuses where "add again" is offered: payment sent or later, and cancelled. Never an order that is still waiting for payment
// (it can be edited, and this keeps the same order from being placed twice).
export const canReorder = view => !!view && !view.canEdit && !view.showPayInfo && view.status !== "pending_payment" && Array.isArray(view.items) && view.items.length > 0;

// items: the order's lines ({id, qty, variant?}); products: live products; cart: current cart lines;
// makeLine(product, variantObjOrNull, qty): builds a cart line.
// Returns { cart, added, notices }: the new cart, how many order lines were added (fully or partly),
// notices: { kind, product?, variant?, qty? } with kind gone | optionGone | soldOut | noPrice | reduced (qty = what the cart holds now) | pack (step, qty: the cart's total is not a multiple of the pack size).
export const planReorder = (items, products, cart, makeLine) => {
  let next = [...(cart || [])];
  const notices = [];
  let added = 0;
  for (const it of items || []) {
    const want = Math.floor(Number(it && it.qty));
    const p = it && products.find(x => x.id === it.id);
    if (!p || p.active === false) { notices.push({ kind: "gone" }); continue; }
    if (!(want >= 1)) continue;
    const hasOptions = !!(p.variants && p.variants.length);
    const v = it.variant ? p.variants && p.variants.find(x => x.label === it.variant) : null;
    if ((it.variant && !v) || (!it.variant && hasOptions)) { notices.push({ kind: "optionGone", product: p, variant: it.variant || null }); continue; }
    const avail = Math.max(Number(v ? (v.stock ?? p.stock) : p.stock) || 0, 0);
    if (avail <= 0) { notices.push({ kind: "soldOut", product: p, variant: it.variant || null }); continue; }
    if (isUnpricedOption(p, it.variant) || !(unitPriceAt(p, it.variant || null, 1) > 0)) { notices.push({ kind: "noPrice", product: p, variant: it.variant || null }); continue; }
    const key = v ? `${p.id}__${v.label}` : p.id;
    const have = next.filter(l => l.id === key).reduce((n, l) => n + l.qty, 0);
    const qty = Math.min(have + want, avail);
    if (qty > have) {
      added++;
      next = have ? next.map(l => (l.id === key ? { ...l, qty } : l)) : [...next, makeLine(p, v, qty)];
    }
    if (qty < have + want) notices.push({ kind: "reduced", product: p, variant: it.variant || null, qty });
  }
  const seen = new Set();
  for (const l of added > 0 ? next : []) {
    const p = products.find(x => x.id === pidOf(l));
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    const off = packMismatch(p, next);
    if (off > 0 && (items || []).some(it => it && it.id === p.id)) notices.push({ kind: "pack", product: p, step: packStepOf(p), qty: off });
  }
  return { cart: next, added, notices };
};
