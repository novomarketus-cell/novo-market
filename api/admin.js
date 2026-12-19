// POST /api/admin — the owner's endpoint. Header: Authorization: Bearer <Firebase ID token>, and the
// account must carry the custom claim admin === true (no token or a bad one: 401; not an admin: 403).
// Body: { action, ... }.
//   order     { orderId, orderAction, payload? } -> {} (reissueLink: { token })
//   stock     { productId, variant?, delta }     -> { stock }
//   tracking  { rows: [{ orderNum, trackingNum }] } -> { matched, skipped }
import { getDb as defaultGetDb, getAdminAuth as defaultGetAuth } from "../server/firebaseAdmin.js";
import { vercelHandler, reply, errorBody } from "../server/http.js";
import { adminAction, adjustStock, applyTracking } from "../server/store.js";

const bearer = headers => {
  const m = /^Bearer\s+(\S+)$/i.exec(String(headers?.authorization || "").trim());
  return m ? m[1] : null;
};

export const createAdminHandler = ({ getDb, getAuth }) => async ({ body, headers, now }) => {
  const idToken = bearer(headers);
  if (!idToken) return { status: 401, body: errorBody("unauthorized") };
  const auth = getAuth(); // NOT_CONFIGURED surfaces here, before the token is judged
  let claims;
  try {
    claims = await auth.verifyIdToken(idToken);
  } catch {
    return { status: 401, body: errorBody("unauthorized") };
  }
  if (claims.admin !== true) return { status: 403, body: errorBody("forbidden") };
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, body: errorBody("bad_input") };

  const db = getDb();
  switch (body.action) {
    case "order": {
      const r = await adminAction(db, body.orderId, body.orderAction, body.payload, now);
      if (!r.ok) return reply(r);
      return { status: 200, body: r.token ? { token: r.token } : {} };
    }
    case "stock": {
      const r = await adjustStock(db, { productId: body.productId, variant: body.variant, delta: body.delta }, now, "admin");
      return r.ok ? { status: 200, body: { stock: r.stock } } : reply(r);
    }
    case "tracking": {
      const r = await applyTracking(db, body.rows, now);
      return r.ok ? { status: 200, body: { matched: r.matched, skipped: r.skipped } } : reply(r);
    }
    default:
      return { status: 400, body: errorBody("bad_action") };
  }
};

export const handle = createAdminHandler({ getDb: defaultGetDb, getAuth: defaultGetAuth });
export default vercelHandler(handle);
