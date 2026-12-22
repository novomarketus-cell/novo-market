// POST /api/order — the customer's endpoint. Body: { action, ... }.
//   create  { ...order form }                      -> { token, view }
//   get     { token }                              -> { view }
//   paid    { token, paymentMethod, senderName? }  -> { view }
//   edit    { token, lines, expectedTotal? }       -> { view }
//   cancel  { token }                              -> { view }
//   promo   { code }                               -> { promo }
//   site    {}                                     -> { open }
// Before launch the shop is closed (../server/siteState.js): every action but "site" answers 403 site_closed,
// unless the request carries an admin's ID token (Authorization: Bearer), checked as /api/admin does.
// A response only ever carries publicView of the caller's own order (and its token on create).
import { getDb as defaultGetDb, getAdminAuth as defaultGetAuth } from "../server/firebaseAdmin.js";
import { vercelHandler, reply, errorBody, bearer } from "../server/http.js";
import { isSiteOpen } from "../server/siteState.js";
import { hitRate, HOUR, LIMITS } from "../server/rateLimit.js";
import { createOrder, getView, customerAction, checkPromo } from "../server/store.js";
import { defaultMailer } from "../server/notices.js";
import { autoSend } from "../server/autoMail.js";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const NOT_FOUND = () => ({ status: 404, body: errorBody("not_found") });

const TOKEN_ACTIONS = new Set(["get", "paid", "edit", "cancel"]);

// Only for a closed site. No token, a bad one or one that cannot be checked: an ordinary customer.
const isAdminRequest = async (headers, getAuth) => {
  const idToken = bearer(headers);
  if (!idToken) return false;
  try {
    return (await getAuth().verifyIdToken(idToken, true)).admin === true;
  } catch {
    return false;
  }
};

export const createOrderHandler = ({ getDb, getAuth = defaultGetAuth, mail = defaultMailer, mailTiming }) => async ({ body, headers, ip, now }) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, body: errorBody("bad_input") };
  const { action } = body;
  // A malformed token gets the same answer as an unknown one, without touching the database.
  if (TOKEN_ACTIONS.has(action) && (typeof body.token !== "string" || !TOKEN.test(body.token))) return NOT_FOUND();
  const db = getDb();
  // The one place the site lock is checked, before any counter or order write. It stands in front of the whole
  // switch, so an action added later is locked too.
  const open = await isSiteOpen(db);
  if (action === "site") return { status: 200, body: { open } };
  if (!open && !(await isAdminRequest(headers, getAuth))) return reply({ code: "site_closed" });
  switch (action) {
    case "create": {
      const { action: _a, ...raw } = body;
      const r = await createOrder(db, raw, { now, ip });
      // The order is saved; the order mail cannot change the answer (autoSend never throws).
      if (!r.ok) return reply(r);
      const mailed = await autoSend(db, mail, { orderId: r.orderId, type: "order" }, now, mailTiming);
      // A retry sends nothing new: what the saved order already says stays.
      return { status: 200, body: { token: r.token, view: { ...r.view, emailed: r.view.emailed || mailed } } };
    }
    case "get": {
      const view = await getView(db, body.token, now);
      return view ? { status: 200, body: { view } } : NOT_FOUND();
    }
    case "paid":
    case "edit":
    case "cancel": {
      const payload = action === "paid" ? { paymentMethod: body.paymentMethod, senderName: body.senderName }
        : action === "edit" ? { lines: body.lines, expectedTotal: body.expectedTotal }
        : {};
      const r = await customerAction(db, body.token, action, payload, now);
      return r.ok ? { status: 200, body: { view: r.view } } : reply(r);
    }
    case "promo": {
      if (!(await hitRate(db, `promo:ip:${ip}`, LIMITS.promoPerIp, HOUR, now))) return reply({ code: "rate_limited" });
      const promo = await checkPromo(db, body.code, now);
      return promo ? { status: 200, body: { promo } } : reply({ code: "bad_promo" });
    }
    default:
      return { status: 400, body: errorBody("bad_action") };
  }
};

export const handle = createOrderHandler({ getDb: defaultGetDb });
export default vercelHandler(handle);
