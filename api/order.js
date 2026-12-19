// POST /api/order — the customer's endpoint. Body: { action, ... }.
//   create  { ...order form }                      -> { token, view }
//   get     { token }                              -> { view }
//   paid    { token, paymentMethod, senderName? }  -> { view }
//   edit    { token, lines, expectedTotal? }       -> { view }
//   cancel  { token }                              -> { view }
//   promo   { code }                               -> { promo }
// A response only ever carries publicView of the caller's own order (and its token on create).
import { getDb as defaultGetDb } from "../server/firebaseAdmin.js";
import { vercelHandler, reply, errorBody } from "../server/http.js";
import { hitRate, HOUR, LIMITS } from "../server/rateLimit.js";
import { createOrder, getView, customerAction, checkPromo } from "../server/store.js";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const NOT_FOUND = () => ({ status: 404, body: errorBody("not_found") });

export const createOrderHandler = ({ getDb }) => async ({ body, ip, now }) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, body: errorBody("bad_input") };
  const { action } = body;
  switch (action) {
    case "create": {
      const { action: _a, ...raw } = body;
      const r = await createOrder(getDb(), raw, { now, ip });
      return r.ok ? { status: 200, body: { token: r.token, view: r.view } } : reply(r);
    }
    case "get": {
      // A malformed token gets the same answer as an unknown one, without touching the database.
      if (typeof body.token !== "string" || !TOKEN.test(body.token)) return NOT_FOUND();
      const view = await getView(getDb(), body.token, now);
      return view ? { status: 200, body: { view } } : NOT_FOUND();
    }
    case "paid":
    case "edit":
    case "cancel": {
      if (typeof body.token !== "string" || !TOKEN.test(body.token)) return NOT_FOUND();
      const payload = action === "paid" ? { paymentMethod: body.paymentMethod, senderName: body.senderName }
        : action === "edit" ? { lines: body.lines, expectedTotal: body.expectedTotal }
        : {};
      const r = await customerAction(getDb(), body.token, action, payload, now);
      return r.ok ? { status: 200, body: { view: r.view } } : reply(r);
    }
    case "promo": {
      const db = getDb();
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
