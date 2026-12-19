// Browser-history helpers for the customer page's screens (home, shop, product detail, cart, checkout ...). Pure functions: no React, no window.
// A "view" is { page, step, sel }: sel is the open product's id (or null), step only matters on the cart page (0 cart, 1 checkout, 2 payment, 3 done).
// Every history entry the page makes carries state.nv = { key, page, step, sel, prev }; prev is the key of the view the customer came from.

export const PAGES = ["home", "shop", "brands", "cart", "history"];

export const productPath = id => `/p/${encodeURIComponent(id)}`;

// Product id from a pathname like /p/abc123 (a trailing slash is fine); null for any other path.
export const productIdFromPath = pathname => {
  const m = /^\/p\/([^/]+)\/?$/.exec(pathname || "");
  if (!m) return null;
  try { const id = decodeURIComponent(m[1]); return id && id.length <= 200 ? id : null; } catch (e) { return null; }
};

const normalize = v => ({ page: PAGES.includes(v.page) ? v.page : "home", step: v.page === "cart" ? Math.min(Math.max(Number(v.step) || 0, 0), 3) : 0, sel: v.sel ? String(v.sel) : null });
export const viewKey = v => { const n = normalize(v); return `${n.page}|${n.step}|${n.sel || ""}`; };
export const viewUrl = v => { const n = normalize(v); return n.sel ? productPath(n.sel) : "/"; };

// A history entry's state back to a clean view; null when it is not one of ours.
export const viewFromEntry = nv => {
  if (!nv || typeof nv !== "object" || typeof nv.key !== "string" || !PAGES.includes(nv.page)) return null;
  return normalize({ page: nv.page, step: nv.step, sel: typeof nv.sel === "string" ? nv.sel : null });
};

// What to do with browser history when the on-screen view becomes `next`. cur is the current entry's state.nv (or null on the first call).
//   none     the entry already shows this view (we got here through back/forward)
//   back     `next` is the screen the customer came from: go back one entry instead of stacking another copy
//   replace  swap the current entry: the first entry, a view that must not be returned to (payment/done after an order),
//            a product opened by link and then closed (nothing to go back to inside the site), or `forceReplace`
//   push     a new entry
// entry is the state.nv to store for replace/push; url is the address bar value.
export const planHistory = (cur, next, { forceReplace = false } = {}) => {
  const n = normalize(next);
  const key = viewKey(n);
  const url = viewUrl(n);
  if (cur && cur.key === key) return { action: "none" };
  const entry = prev => ({ key, page: n.page, step: n.step, sel: n.sel, prev });
  if (!cur) return { action: "replace", entry: entry(null), url };
  if (forceReplace || (n.page === "cart" && n.step >= 2)) return { action: "replace", entry: entry(cur.prev ?? null), url };
  if (cur.prev === key) return { action: "back" };
  if (cur.sel && !n.sel && !cur.prev) return { action: "replace", entry: entry(null), url };
  return { action: "push", entry: entry(cur.key), url };
};
