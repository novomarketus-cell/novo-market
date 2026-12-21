// Pure helpers for changing a placed order from the customer page (src/order-edit.jsx). No React, no Firebase.
// The price, the stock and the rules are the server's (server/lifecycle.js planCustomer); this only keeps the lines being edited
// and says how many of a product the customer may ask for, so the buttons stop where the server would refuse.
import { isUnpricedOption } from "./pricing.js";
import { lineStep } from "./cart.js";

export const lineKey = l => `${l.id}__${l.variant || ""}`;

// The order's items as the lines `edit` takes: { id, qty, variant? }.
export const editLinesOf = items => (items || []).map(it => ({ id: it.id, qty: it.qty, ...(it.variant ? { variant: it.variant } : {}) }));

// Most the customer can ask for on a line: what is on the shelf now plus what this order already holds of it. 0 when the product is gone.
export const capOf = (products, line, prevItems) => {
  const p = (products || []).find(x => x.id === line.id);
  if (!p || p.active === false) return 0;
  const v = line.variant ? (p.variants || []).find(x => x.label === line.variant) : null;
  if (line.variant && !v) return 0;
  const shelf = Math.max(Number(v ? (v.stock ?? p.stock) : p.stock) || 0, 0);
  const held = (prevItems || []).find(it => lineKey(it) === lineKey(line));
  return shelf + (held ? held.qty : 0);
};

export const setLineQty = (lines, key, qty) => (qty <= 0 ? lines.filter(l => lineKey(l) !== key) : lines.map(l => (lineKey(l) === key ? { ...l, qty } : l)));

// One more of a product (and flavor): one pack for a pack-size product without options. reason is "sold_out" (nothing more to give) or "no_price" (an option whose price is gone); the lines then come back unchanged.
export const addOne = (lines, products, product, variant, prevItems) => {
  if (variant && isUnpricedOption(product, variant)) return { lines, reason: "no_price" };
  const line = { id: product.id, qty: 1, ...(variant ? { variant: variant.label } : {}) };
  const key = lineKey(line);
  const have = lines.find(l => lineKey(l) === key);
  const qty = (have ? have.qty : 0) + lineStep(product);
  if (qty > capOf(products, line, prevItems)) return { lines, reason: "sold_out" };
  return { lines: have ? setLineQty(lines, key, qty) : [...lines, { ...line, qty }] };
};

export const sameLines = (a, b) => a.length === b.length && a.every(l => { const o = b.find(x => lineKey(x) === lineKey(l)); return !!o && o.qty === l.qty; });

// A failed edit or cancel as the kind of message to show.
export const editFailKind = e => {
  const code = e && e.code;
  if (["out_of_stock", "total_changed", "not_editable", "not_cancellable", "needs_review", "network", "rate_limited", "min_qty", "pack_step", "unknown_product", "not_found"].includes(code)) return code;
  if (["unknown_variant", "price_zero", "unpriced_option"].includes(code)) return "unknown_product";
  if (code === "bad_qty") return "needs_review";
  return "generic";
};
