// Browser-history helpers for the customer page's screens (home, shop, product detail, cart, checkout ...). Pure functions: no React, no window.
// A "view" is { page, step, sel }: sel is the open product's id (or null; on the "order" page it is the order's secret token),
// step only matters on the cart page (0 cart, 1 checkout, 2 payment, 3 done).
// Every history entry the page makes carries state.nv = { key, page, step, sel, prev }; prev is the key of the view the customer came from.

export const PAGES = ["home", "shop", "brands", "cart", "history", "order"];

export const productPath = id => `/p/${encodeURIComponent(id)}`;

// Product id from a pathname like /p/abc123 (a trailing slash is fine); null for any other path.
export const productIdFromPath = pathname => {
  const m = /^\/p\/([^/]+)\/?$/.exec(pathname || "");
  if (!m) return null;
  try { const id = decodeURIComponent(m[1]); return id && id.length <= 200 ? id : null; } catch (e) { return null; }
};

export const orderPath = token => `/o/${token}`;

// Order token from a pathname like /o/<43 characters of A-Z a-z 0-9 _ ->; null for any other path (the server's token format).
export const orderTokenFromPath = pathname => {
  const m = /^\/o\/([A-Za-z0-9_-]{43})\/?$/.exec(pathname || "");
  return m ? m[1] : null;
};

const normalize = v => {
  const page = PAGES.includes(v.page) ? v.page : "home";
  const sel = v.sel ? String(v.sel) : null;
  if (page === "order") return orderTokenFromPath(orderPath(sel)) ? { page, step: 0, sel } : { page: "history", step: 0, sel: null }; // an order page without a usable token is the orders list
  return { page, step: page === "cart" ? Math.min(Math.max(Number(v.step) || 0, 0), 3) : 0, sel };
};
export const viewKey = v => { const n = normalize(v); return `${n.page}|${n.step}|${n.sel || ""}`; };
export const viewUrl = v => { const n = normalize(v); return n.page === "order" ? orderPath(n.sel) : n.page === "history" ? "/orders" : n.sel ? productPath(n.sel) : "/"; };

// A history entry's state back to a clean view; null when it is not one of ours.
export const viewFromEntry = nv => {
  if (!nv || typeof nv !== "object" || typeof nv.key !== "string" || !PAGES.includes(nv.page)) return null;
  return normalize({ page: nv.page, step: nv.step, sel: typeof nv.sel === "string" ? nv.sel : null });
};

// What to do with browser history when the on-screen view becomes `next`. cur is the current entry's state.nv (or null on the first call).
//   none     the entry already shows this view (we got here through back/forward)
//   back     `next` is the screen the customer came from: go back one entry instead of stacking another copy
//   replace  swap the current entry: the first entry, a view that must not be returned to (payment/done after an order, the page of the order just placed from the checkout),
//            (an order opened from the orders list is a new entry, so Back returns to the list),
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
  if (forceReplace || (n.page === "cart" && n.step >= 2) || (n.page === "order" && cur.page === "cart")) return { action: "replace", entry: entry(cur.prev ?? null), url };
  if (cur.prev === key) return { action: "back" };
  if (cur.sel && !n.sel && !cur.prev) return { action: "replace", entry: entry(null), url };
  return { action: "push", entry: entry(cur.key), url };
};
