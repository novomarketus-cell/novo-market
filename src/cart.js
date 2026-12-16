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

// New lines with one line set to qty: removed at 0, updated if present, otherwise appended via make(qty).
export const withLineQty = (lines, key, qty, make) => {
  if (qty <= 0) return lines.filter(l => l.id !== key);
  if (lines.some(l => l.id === key)) return lines.map(l => (l.id === key ? { ...l, qty } : l));
  return [...lines, make(qty)];
};
