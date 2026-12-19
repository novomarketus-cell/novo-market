// What the owner changed in a product's stock numbers, as deltas for the server: (product as opened, product to save) ->
// [{ productId, variant, delta }]. variant is null for the product's own stock. Only numbers that exist in both
// versions give a delta. A new product, a new flavor, a removed flavor, or flavors turned on/off gives none:
// those numbers are stored as typed (nothing else can be holding that stock).
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const flavors = p => (Array.isArray(p && p.variants) ? p.variants : []);
const dup = list => new Set(list.map(v => v.label)).size !== list.length;

export const stockDeltas = (before, after) => {
  if (!before || !after) return [];
  const productId = after.id ?? before.id;
  const bv = flavors(before);
  const av = flavors(after);
  if ((bv.length > 0) !== (av.length > 0)) return [];
  if (bv.length === 0) {
    const delta = num(after.stock) - num(before.stock);
    return delta === 0 ? [] : [{ productId, variant: null, delta }];
  }
  if (dup(bv) || dup(av)) return [];
  const out = [];
  for (const v of av) {
    const old = bv.find(x => x.label === v.label);
    if (!old) continue;
    const delta = num(v.stock) - num(old.stock);
    if (delta !== 0) out.push({ productId, variant: v.label, delta });
  }
  return out;
};
