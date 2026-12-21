// Price helpers shared by the customer page. Pure functions: no React, no Firebase.
import { packStepOf } from "./cart.js";

export const basePrice = p => {
  if (p.sale && p.salePrice > 0) return p.salePrice;
  return p.price || 0;
};

export const tieredPrice = (p, qty) => {
  if (!p.tiered || !p.tiered.length) return basePrice(p);
  const sorted = [...p.tiered].sort((a, b) => Number(b.qty) - Number(a.qty));
  for (const t of sorted) if (qty >= Number(t.qty)) return Number(t.price);
  return basePrice(p);
};

// A cart line's id is `${productId}__${variant}`, with productId set; an order line's id is the product id.
const pidOf = line => line.productId || line.id;

// Unit price of one product (or one of its variants) bought at a tier quantity.
// The variant's price replaces the product's, as addToCart does; the lower of base and tier wins.
export const unitPriceAt = (product, variantLabel, qty) => {
  const v = variantLabel && product.variants ? product.variants.find(x => x.label === variantLabel) : null;
  const pp = v ? { ...product, price: Number(v.price), salePrice: Number(v.salePrice || v.price) } : product;
  return Math.min(basePrice(pp), tieredPrice(pp, qty));
};

// Quantity that decides a line's tier: every flavor of the product when mixMatch is on, else the line itself.
export const tierQty = (product, line, lines) => {
  if (!product.mixMatch) return line.qty;
  const pid = pidOf(line);
  return lines.filter(l => pidOf(l) === pid).reduce((s, l) => s + l.qty, 0);
};

export const lineUnitPrice = (product, line, lines) => unitPriceAt(product, line.variant, tierQty(product, line, lines));

// The product's own option matching a selection; null when the selection belongs to another product.
export const pickVariant = (product, sel) => (sel && product.variants && product.variants.find(v => v.label === sel.label)) || null;

// Quantity the detail page's tier box highlights for the selected option.
export const selectedTierQty = (product, lines, selLabel) => {
  const mine = lines.filter(l => pidOf(l) === product.id);
  if (product.mixMatch) return mine.reduce((s, l) => s + l.qty, 0);
  if (product.variants && product.variants.length) return mine.find(l => l.variant === selLabel)?.qty || 0;
  return mine[0]?.qty || 0;
};

// Quantity to set on the selected option's line when a tier button is pressed.
// With mixMatch the other flavors already in the cart count toward the tier.
export const fillQty = (product, lines, selLabel, tierQ) => {
  if (!product.mixMatch) return tierQ;
  const others = lines.filter(l => pidOf(l) === product.id && l.variant !== selLabel).reduce((s, l) => s + l.qty, 0);
  return Math.max(1, tierQ - others);
};

// Price list by quantity for the detail page: totals from the minimum up to the last tier, then that tier's unit price.
// A pack-size product (packStep) lists only multiples of its pack size, and its last "N+" chip is the first multiple at or above the last tier.
export const bundlePrices = product => {
  if (!product.tiered || !product.tiered.length) return [];
  const step = packStepOf(product);
  const lastTier = Math.max(...product.tiered.map(t => Number(t.qty)));
  const last = step ? Math.ceil(lastTier / step) * step : lastTier;
  const from = Math.max(Number(product.minQty) || 1, 1);
  const out = [];
  for (let n = step ? Math.ceil(from / step) * step : from; n < last; n += step || 1) {
    out.push({ qty: n, total: Math.round(unitPriceAt(product, undefined, n) * 100) * n / 100 });
  }
  out.push({ qty: last, plus: true, unit: unitPriceAt(product, undefined, last) });
  return out;
};

// An option price counts only when it is a number above 0 (blank, 0, negative and text do not).
const validOptionPrice = x => (typeof x === "number" || (typeof x === "string" && x.trim() !== "")) && Number.isFinite(Number(x)) && Number(x) > 0;

// Unbuyable option: the product has options and at least one of them has a price above 0, but this one has none.
// A product whose options are all unpriced is left alone (that is not "partly priced"), and so is any product without options.
// `variant` is an option object or its label; an unknown label is not flagged.
export const isUnpricedOption = (product, variant) => {
  const label = typeof variant === "string" ? variant : variant && variant.label;
  const vs = product && product.variants;
  if (!label || !vs || !vs.length) return false;
  const v = vs.find(x => x.label === label);
  return !!v && vs.some(x => validOptionPrice(x.price)) && !validOptionPrice(v.price);
};

// True when any option of the product is unbuyable by the rule above.
export const hasUnpricedOption = product => !!(product && product.variants && product.variants.some(v => isUnpricedOption(product, v)));

// A cart or order line that sits on an unbuyable option of its (live) product.
export const isUnpricedLine = (product, line) => !!(line && line.variant) && isUnpricedOption(product, line.variant);
