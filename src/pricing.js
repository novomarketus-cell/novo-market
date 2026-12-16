// Price helpers shared by the customer page. Pure functions: no React, no Firebase.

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
export const bundlePrices = product => {
  if (!product.tiered || !product.tiered.length) return [];
  const last = Math.max(...product.tiered.map(t => Number(t.qty)));
  const out = [];
  for (let n = Math.max(Number(product.minQty) || 1, 1); n < last; n++) {
    out.push({ qty: n, total: Math.round(unitPriceAt(product, undefined, n) * 100) * n / 100 });
  }
  out.push({ qty: last, plus: true, unit: unitPriceAt(product, undefined, last) });
  return out;
};
