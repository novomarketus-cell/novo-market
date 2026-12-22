// Browser calls to the order server (/api/order, /api/admin). Not used by any page yet.
// No Firebase import here: the admin page hands over its ID token getter once with
// setAdminTokenSource(getAdminIdToken) (from ./firebase.js) before calling adminApi.

export class ApiError extends Error {
  constructor(code, status, detail) {
    super(code);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

let adminTokenSource = null;
export const setAdminTokenSource = fn => { adminTokenSource = fn; };

// The customer page's token getter (setVisitorTokenSource(getAdminIdToken)): while the shop is closed, the server
// takes orders only from a signed-in admin. Without a token the call goes out as an ordinary customer's.
let visitorTokenSource = null;
export const setVisitorTokenSource = fn => { visitorTokenSource = fn; };

// Called when the server refuses a customer call because the shop is closed. Returns an unsubscribe function.
const closedListeners = new Set();
export const onSiteClosed = fn => { closedListeners.add(fn); return () => closedListeners.delete(fn); };

const TIMEOUT_MS = 20000;

const post = async (path, body, idToken) => {
  const headers = { "content-type": "application/json" };
  if (idToken) headers.authorization = `Bearer ${idToken}`;
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
  let res;
  try {
    res = await fetch(path, { method: "POST", headers, body: JSON.stringify(body), ...(ctrl ? { signal: ctrl.signal } : {}) });
  } catch {
    throw new ApiError("network", 0);
  } finally {
    if (timer) clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* no JSON body */ }
  if (res.status !== 200) throw new ApiError((data && data.error) || "server", res.status, data ? data.detail : undefined);
  return data;
};

// action: create | get | paid | edit | cancel | promo | site
export const orderApi = async (action, payload = {}) => {
  let token = null;
  try { if (visitorTokenSource) token = await visitorTokenSource(); } catch { /* goes out without it */ }
  try {
    return await post("/api/order", { ...payload, action }, token);
  } catch (e) {
    if (e.code === "site_closed") closedListeners.forEach(fn => fn());
    throw e;
  }
};

// action: order | stock | tracking
export const adminApi = async (action, payload = {}) => {
  const token = adminTokenSource ? await adminTokenSource() : null;
  if (!token) throw new ApiError("unauthorized", 401);
  return post("/api/admin", { ...payload, action }, token);
};

// Admin order helpers (same server route, same error style: ApiError with .code).
export const adminSetNote = (orderId, note) => adminApi("note", { orderId, note });
// kind: "pay" | "ship"; method: "email" (the server sends body) | "copy" (only records that the owner sent it another way)
export const adminSendNotice = (orderId, { kind, method, body }) => adminApi("notice", { orderId, kind, method, ...(method === "email" ? { body } : {}) });
export const adminArchiveOrder = (orderId, archived) => adminApi("archive", { orderId, archived: !!archived });
export const adminDeleteOrder = orderId => adminApi("deleteOrder", { orderId });
export const adminTestMail = () => adminApi("testMail");
// Product change history: productSave records what changed, so it can be listed and reverted.
export const adminProductSave = (productId, patch) => adminApi("productSave", { productId, patch });
export const adminProductHistory = ({ productId, limit } = {}) => adminApi("productHistory", { ...(productId ? { productId } : {}), ...(limit ? { limit } : {}) });
export const adminProductRevert = changeId => adminApi("productRevert", { changeId });
export const adminSiteStatus = () => adminApi("siteStatus");
export const adminSetSite = open => adminApi("siteSet", { open });
