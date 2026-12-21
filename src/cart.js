// Cart-line helpers shared by the customer page. Pure functions: no React, no Firebase.

// A cart line's id is `${productId}__${variant}`, with productId set; an order line's id is the product id.
const pidOf = line => line.productId || line.id;

// Total quantity of one product across all its lines (every flavor).
export const productQty = (productId, lines) => lines.filter(l => pidOf(l) === productId).reduce((s, l) => s + l.qty, 0);

// How many more of a product are needed to reach its minimum; 0 when it is not in the cart or has no minimum.
export const minShortfall = (product, lines) => {
  const min = Number(product.minQty) || 0;
  const q = productQty(product.id, lines);
  return q > 0 && q < min ? min - q : 0;
};

// Pack size of a product sold only in sets (5, 10, ...): 0 when it has none. 1 is the same as none.
export const packStepOf = product => { const n = Math.floor(Number(product && product.packStep)); return n > 1 ? n : 0; };

// The product's quantity when it is in the cart but not a multiple of its pack size (every flavor counted together); 0 when fine.
export const packMismatch = (product, lines) => {
  const step = packStepOf(product);
  const q = productQty(product.id, lines);
  return step > 0 && q > 0 && q % step !== 0 ? q : 0;
};

// How much one press of a product's stepper changes the quantity: the pack size for a product without options, otherwise 1
// (with options the customer builds the pack flavor by flavor, and the total is checked as a whole).
export const lineStep = product => (product && product.variants && product.variants.length ? 0 : packStepOf(product)) || 1;

// Like editShortfall: an order edit is only blocked when it changes that product's quantity.
export const editPackMismatch = (product, oldLines, newLines) =>
  productQty(product.id, oldLines) === productQty(product.id, newLines) ? 0 : packMismatch(product, newLines);

// New lines with one line set to qty: removed at 0, updated if present, otherwise appended via make(qty).
export const withLineQty = (lines, key, qty, make) => {
  if (qty <= 0) return lines.filter(l => l.id !== key);
  if (lines.some(l => l.id === key)) return lines.map(l => (l.id === key ? { ...l, qty } : l));
  return [...lines, make(qty)];
};

// Shortfall that should block an order edit: only when the edit changes that product's quantity,
// so an older order that already has fewer than the minimum can still change its other items.
export const editShortfall = (product, oldLines, newLines) =>
  productQty(product.id, oldLines) === productQty(product.id, newLines) ? 0 : minShortfall(product, newLines);

// One row per flavor for the detail page's steppers. A sold-out flavor keeps its quantity so it can still be removed,
// and a cart line whose flavor no longer exists gets its own row (orphan) instead of vanishing from the list.
export const flavorRows = (product, lines) => {
  const mine = lines.filter(l => pidOf(l) === product.id);
  const rows = (product.variants || []).map(v => {
    const cap = Math.max(Number(v.stock ?? 0) || 0, 0);
    return { variant: v, label: v.label, q: mine.find(l => l.variant === v.label)?.qty || 0, cap, sold: cap <= 0, left: cap > 0 && cap <= 10 ? cap : 0 };
  });
  for (const l of mine) {
    if (!rows.some(r => r.label === l.variant)) rows.push({ variant: null, label: l.variant || "", q: l.qty, cap: 0, sold: true, left: 0, orphan: true });
  }
  return rows;
};

// A cart line for a product (and option): the product's own fields, with the option's price when one is chosen.
// An option line's id is `${productId}__${label}`; a plain product's is its product id.
export const cartLineOf = (p, variant, qty) => {
  const item = { ...p, id: variant ? `${p.id}__${variant.label}` : p.id, productId: p.id, qty };
  if (variant) { item.variant = variant.label; item.price = Number(variant.price); if (p.sale) item.salePrice = Number(variant.salePrice || variant.price); }
  return item;
};
