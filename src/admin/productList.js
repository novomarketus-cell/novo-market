// Pure helpers for the product list: what is shown in which order, moving one product, and the typed-but-not-saved
// numbers (kept outside the row, so folding a row or filtering the list never throws them away).
import { LOW_STOCK } from "./adminLogic.js";

const rank = p => (typeof p.order === "number" ? p.order : 9999);
const byName = (a, b) => (a.nameKo || "").localeCompare(b.nameKo || "");
const shownPrice = p => Number(p.sale ? p.salePrice : p.price) || 0;
const SORTS = {
  order: (a, b) => rank(a) - rank(b) || byName(a, b),
  name: byName,
  price: (a, b) => shownPrice(a) - shownPrice(b),
  priceDesc: (a, b) => shownPrice(b) - shownPrice(a),
  stock: (a, b) => stockSummary(a).total - stockSummary(b).total,
  stockDesc: (a, b) => stockSummary(b).total - stockSummary(a).total,
};

export function listProducts(products, { archived = false, category = "all", q = "", sort = "order" } = {}) {
  const needle = q.trim().toLowerCase();
  return products
    .filter(p => !!p.archived === archived && (category === "all" || p.category === category) && (!needle || [p.nameKo, p.nameEn, p.brand].some(s => (s || "").toLowerCase().includes(needle))))
    .sort(SORTS[sort] || SORTS.order);
}

// A new list with the item at `from` moved to `to`; null when nothing would move.
export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return null;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function stockSummary(p) {
  const options = Array.isArray(p.variants) ? p.variants.filter(v => v && v.label) : [];
  const counts = (options.length ? options : [p]).map(x => Number(x.stock) || 0);
  return { total: counts.reduce((n, s) => n + s, 0), options: options.length, out: counts.filter(s => s <= 0).length, low: counts.filter(s => s > 0 && s <= LOW_STOCK).length };
}

// A draft is { base, text }: `base` is the stored value when the owner started typing. Once the stored value moves
// on (saved, or an order took stock), the old draft no longer applies.
export const draftKey = (pid, field, variant) => `${pid}\u0000${field}\u0000${variant ?? ""}`;
export const draftText = (draft, value) => (draft && draft.base === value ? draft.text : value);
export const isDirtyDraft = (draft, value) => draftText(draft, value) !== value;

// The text a quick-edit box shows for a stored number.
export function storedText(p, field, variant) {
  if (field === "salePrice") return p.sale && Number(p.salePrice) > 0 ? String(Number(p.salePrice)) : "";
  if (field === "price") return String(Number(p.price) || 0);
  const source = variant != null ? (p.variants || []).find(v => v.label === variant) : p;
  return String(Number(source && source.stock) || 0);
}

// Drops drafts that no longer differ from what is stored (saved, changed elsewhere, or the product or option is gone),
// so an old draft can never come back. Returns the same object when there is nothing to drop.
export function pruneDrafts(products, drafts) {
  if (!products.length) return drafts;
  const keep = Object.entries(drafts).filter(([key, draft]) => {
    const [pid, field, variant] = key.split("\u0000");
    const p = products.find(x => x.id === pid);
    return !!p && isDirtyDraft(draft, storedText(p, field, variant || null));
  });
  return keep.length === Object.keys(drafts).length ? drafts : Object.fromEntries(keep);
}
export const draftedIds = drafts => new Set(Object.keys(drafts).map(key => key.split("\u0000")[0]));
