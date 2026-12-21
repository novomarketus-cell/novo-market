// What the customer page remembers on this device (cart, checkout details, language). Pure functions: no React, no Firebase.
// The cart is stored as product id + option + quantity only. Names, prices and stock are never stored:
// they are looked up again from the live product list when the cart is restored.
import { unitPriceAt, isUnpricedOption } from "./pricing.js";
import { packMismatch, packStepOf } from "./cart.js";

export const CART_KEY = "novo.cart";
export const INFO_KEY = "novo.info";
export const LANG_KEY = "novo.lang";
export const CART_MAX_AGE = 30 * 24 * 60 * 60 * 1000; // a cart left for a month is dropped, so prices and stock can't be badly stale
const MAX_LINES = 100;
const MAX_QTY = 999;
// Left out on purpose: gate code, and anything about the order itself (there is no payment id any more).
// Email and phone are remembered like the address: only when the customer ticks "remember on this device", under that same consent,
// because the email is required on every order and would otherwise be typed again each time.
export const INFO_FIELDS = ["name", "phone", "email", "addr", "addr2", "city", "state", "zip", "ig"];

/* ─── Storage access: every call is safe when localStorage is blocked, full or missing ─── */
export const getStore = () => {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    s.setItem("novo.probe", "1"); s.removeItem("novo.probe"); // Safari private mode and blocked storage throw here
    return s;
  } catch (e) { return null; }
};
export const loadJSON = (store, key) => { try { const raw = store && store.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; } };
export const saveJSON = (store, key, value) => { try { if (store) store.setItem(key, JSON.stringify(value)); return !!store; } catch (e) { return false; } };
export const dropKey = (store, key) => { try { if (store) store.removeItem(key); } catch (e) { /* nothing to do */ } };

/* ─── Cart ─── */
const pidOf = line => line.productId || line.id;

// Cart lines to the stored form; null for an empty cart (the caller removes the key).
export const packCart = (cart, now = Date.now()) => {
  const lines = (cart || []).filter(l => l && pidOf(l) && l.qty > 0).map(l => ({ pid: String(pidOf(l)), variant: l.variant ? String(l.variant) : null, qty: Math.floor(l.qty) }));
  return lines.length ? { v: 1, savedAt: now, lines } : null;
};

// Stored form back to clean {pid, variant, qty} lines; anything unreadable, from another version or too old gives [].
export const unpackCart = (raw, now = Date.now()) => {
  if (!raw || typeof raw !== "object" || raw.v !== 1 || !Array.isArray(raw.lines)) return [];
  if (typeof raw.savedAt !== "number" || now - raw.savedAt > CART_MAX_AGE || raw.savedAt > now + 24 * 60 * 60 * 1000) return [];
  const seen = new Set();
  const out = [];
  for (const l of raw.lines) {
    if (!l || typeof l.pid !== "string" || !l.pid || l.pid.length > 200) continue;
    if (l.variant != null && (typeof l.variant !== "string" || l.variant.length > 200)) continue;
    const qty = Number(l.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) continue;
    const key = `${l.pid}__${l.variant || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ pid: l.pid, variant: l.variant || null, qty });
    if (out.length >= MAX_LINES) break;
  }
  return out;
};

// Rebuild cart lines from stored lines and the live products. makeLine(product, variantObjOrNull, qty) builds a cart line.
// notices: { kind, product?, variant?, qty?, min? } with kind one of
//   gone (product removed or hidden), optionGone (flavor/size removed, or the product's options changed), soldOut, noPrice,
//   reduced (less stock than saved; qty is what was kept), min (below the product's minimum quantity; the cart screen already blocks checkout),
//   pack (not a multiple of the product's packStep; step and qty say which; checkout is blocked the same way).
export const restoreCart = (stored, products, makeLine) => {
  const lines = [];
  const notices = [];
  for (const s of stored) {
    const p = products.find(x => x.id === s.pid);
    if (!p || p.active === false) { notices.push({ kind: "gone" }); continue; }
    const hasOptions = !!(p.variants && p.variants.length);
    const v = s.variant ? (p.variants || []).find(x => x.label === s.variant) : null;
    if ((s.variant && !v) || (!s.variant && hasOptions)) { notices.push({ kind: "optionGone", product: p, variant: s.variant }); continue; }
    const avail = Math.max(Number(v ? (v.stock ?? p.stock) : p.stock) || 0, 0);
    if (avail <= 0) { notices.push({ kind: "soldOut", product: p, variant: s.variant }); continue; }
    const price = unitPriceAt(p, s.variant, s.qty);
    if (isUnpricedOption(p, s.variant) || !(price > 0)) { notices.push({ kind: "noPrice", product: p, variant: s.variant }); continue; }
    const qty = Math.min(s.qty, avail);
    if (qty < s.qty) notices.push({ kind: "reduced", product: p, variant: s.variant, qty });
    lines.push(makeLine(p, v, qty));
  }
  for (const l of lines) {
    const p = products.find(x => x.id === pidOf(l));
    const min = Number(p && p.minQty) || 0;
    const q = lines.filter(x => pidOf(x) === p.id).reduce((n, x) => n + x.qty, 0);
    if (min > 0 && q < min && !notices.some(n => n.kind === "min" && n.product === p)) notices.push({ kind: "min", product: p, min });
    if (packMismatch(p, lines) && !notices.some(n => n.kind === "pack" && n.product === p)) notices.push({ kind: "pack", product: p, step: packStepOf(p), qty: q });
  }
  return { lines, notices };
};

/* ─── Checkout details (only when the customer ticked "remember") ─── */
// null when the customer did not opt in, so nothing is stored.
export const packInfo = (info, remember) => {
  if (!remember) return null;
  const out = {};
  for (const k of INFO_FIELDS) out[k] = typeof info[k] === "string" ? info[k].slice(0, 120) : "";
  return { v: 1, remember: true, info: out };
};

// Stored form back to { info } with only the allowed fields; null when the stored data is not valid.
export const unpackInfo = raw => {
  if (!raw || typeof raw !== "object" || raw.v !== 1 || raw.remember !== true || !raw.info || typeof raw.info !== "object") return null;
  const info = {};
  for (const k of INFO_FIELDS) info[k] = typeof raw.info[k] === "string" ? raw.info[k].slice(0, 120) : "";
  return { info };
};

/* ─── Language ─── */
export const readLang = raw => (raw === "ko" || raw === "en" ? raw : null);
