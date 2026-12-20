// What the product card and the product page say about a product: is it on sale, is it sold out. Pure functions: no React, no Firebase.
// The same rules as the price and the stock the shop really uses (src/pricing.js basePrice, server/stock.js: a missing stock counts as 0 for a flavor).

// On sale only when the sale switch is on and the sale price is a real price below the regular price.
export const saleOn = p => !!(p && p.sale && Number(p.salePrice) > 0 && Number(p.price) > 0 && Number(p.salePrice) < Number(p.price));

// The "-N%" shown next to the struck-through price; 0 when there is no sale.
export const salePercent = p => (saleOn(p) ? Math.round((1 - Number(p.salePrice) / Number(p.price)) * 100) : 0);

// Sold out: with flavors (options) only when every flavor has no stock; without, when the product has none (a product with no stock field is not sold out).
export const isSoldOut = p => {
  if (!p) return false;
  if (p.variants && p.variants.length) return p.variants.every(v => (Number(v.stock) || 0) <= 0);
  return (p.stock ?? 1) <= 0;
};
