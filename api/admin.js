// POST /api/admin — the owner's endpoint. Header: Authorization: Bearer <Firebase ID token>, and the
// account must carry the custom claim admin === true (no token or a bad one: 401; not an admin: 403).
// Body: { action, ... }.
//   siteStatus {}                              -> { open }   (is the shop open to customers)
//   siteSet    { open: boolean }               -> { open }   (false until the owner opens it)
//   order     { orderId, orderAction, payload? } -> {} (reissueLink: { token })
//   stock     { productId, variant?, delta }     -> { stock }
//   tracking  { rows: [{ orderNum, trackingNum }] } -> { matched, skipped }
//   note      { orderId, note }                  -> {}   (private note, up to 500 characters; empty removes it)
//   notice    { orderId, kind: pay|ship, method: email|copy, body? } -> { sent: true, at } (email) | { at } (copy)
//   archive   { orderId, archived: boolean }     -> {}
//   deleteOrder { orderId }                      -> {}   (cancelled orders with no payment trace only)
//   testMail  {}                                 -> { sent: true }  (always to the shop's own address)
//   productSave    { productId, patch }          -> { changeId | null }  (product information, never stock)
//   productHistory { productId?, limit? }        -> { changes: [{ id, productId, at, by, fields, revertedAt, revertOf }] }
//   productRevert  { changeId }                  -> {}   (409 changed_since / already_reverted)
//   mailSettings    {}                           -> { enabled, ready }
//   setMailSettings { enabled: boolean }         -> { enabled }
//   mailPreview     { type: order|receipt|shipped|notFound|methodChanged, lang: ko|en, method? } -> { subject, text }  (a made-up order;
//                     method "bring" (methodChanged only): an Irvine pickup the shop brings)
//   resendMail      { orderId, type, refundId? } -> { sent: true, at }   (type "refund" needs refundId)
//   refund          { orderId, requestId, amount, method: venmo|zelle, reason: shipping|soldout|cancel|other, note?, sendMail? }
//                                                -> { refundId }   (a record only: the owner sends the money by hand; mails unless sendMail is false)
//   refundCancel    { orderId, refundId }        -> {}   (never mails)
//   orderPdf        { orderId, kind: order|receipt, fresh? } -> { filename, data (base64), createdAt, sentAt }
//                     the copy that was mailed, or a new one (../server/orderFiles.js)
//   refundPreview   { orderId, amount, method, reason, note? } -> { subject, text }
// confirm / revive (receipt), notFound and setMethod { method } (both unless payload.sendMail is false), ship and tracking (shipping mail) also send the automatic mail after the change is
// saved. A mail that fails never changes their answer; it is recorded on the order (../server/autoMail.js).
import { getDb as defaultGetDb, getAdminAuth as defaultGetAuth } from "../server/firebaseAdmin.js";
import { vercelHandler, reply, errorBody, bearer } from "../server/http.js";
import { readSiteOpen, setSiteOpen } from "../server/siteState.js";
import { adminAction, adjustStock, applyTracking, setAdminNote, archiveOrder, deleteOrder, sendNotice, sendTestMail, addRefund, cancelRefund } from "../server/store.js";
import { defaultMailer } from "../server/notices.js";
import { saveProduct, listProductChanges, revertProductChange } from "../server/productHistory.js";
import { autoSend, autoSendBatch, resendMail, getMailSettings, setMailSettings, previewMail, previewRefund } from "../server/autoMail.js";
import { adminPdf } from "../server/orderFiles.js";

// Token problems that mean "sign in again" (401). Anything else is re-thrown.
const BAD_TOKEN = new Set([
  "auth/id-token-revoked", "auth/user-disabled", "auth/id-token-expired", "auth/user-not-found",
  "auth/argument-error", "auth/invalid-id-token",
]);

// The automatic mail an order action is followed by.
const MAIL_AFTER = { confirm: "receipt", revive: "receipt", ship: "shipped", notFound: "notFound", setMethod: "methodChanged" };
// The owner can untick these in the question before the action.
const OPTIONAL = new Set(["notFound", "methodChanged"]);

export const createAdminHandler = ({ getDb, getAuth, mail = defaultMailer, mailTiming }) => async ({ body, headers, now }) => {
  const started = Date.now();
  const idToken = bearer(headers);
  if (!idToken) return { status: 401, body: errorBody("unauthorized") };
  const auth = getAuth(); // NOT_CONFIGURED surfaces here, before the token is judged
  let claims;
  try {
    // true: also refuse a token whose sessions were revoked or whose account is disabled.
    claims = await auth.verifyIdToken(idToken, true);
  } catch (e) {
    if (BAD_TOKEN.has(e && e.code)) return { status: 401, body: errorBody("unauthorized") };
    throw e; // e.g. missing permission to read the account: a server problem, not a bad token (500)
  }
  if (claims.admin !== true) return { status: 403, body: errorBody("forbidden") };
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, body: errorBody("bad_input") };

  const db = getDb();
  // Who goes on a product change record: the part of the account's email before the @, not the whole address.
  const by = String(claims.email || "").split("@")[0] || claims.uid;
  switch (body.action) {
    case "siteStatus":
      return { status: 200, body: { open: await readSiteOpen(db) } };
    case "siteSet": {
      if (typeof body.open !== "boolean") return { status: 400, body: errorBody("bad_input") };
      await setSiteOpen(db, body.open, now);
      return { status: 200, body: { open: body.open } };
    }
    case "order": {
      const r = await adminAction(db, body.orderId, body.orderAction, body.payload, now);
      if (!r.ok) return reply(r);
      const type = Object.prototype.hasOwnProperty.call(MAIL_AFTER, body.orderAction) ? MAIL_AFTER[body.orderAction] : null;
      if (type && !(OPTIONAL.has(type) && body.payload?.sendMail === false)) await autoSend(db, mail, { orderId: body.orderId, type }, now, mailTiming);
      return { status: 200, body: r.token ? { token: r.token } : {} };
    }
    case "stock": {
      const r = await adjustStock(db, { productId: body.productId, variant: body.variant, delta: body.delta }, now, "admin");
      return r.ok ? { status: 200, body: { stock: r.stock } } : reply(r);
    }
    case "tracking": {
      const r = await applyTracking(db, body.rows, now);
      if (!r.ok) return reply(r);
      await autoSendBatch(db, mail, r.newlyNumbered, "shipped", now, { ...mailTiming, spentMs: Date.now() - started });
      return { status: 200, body: { matched: r.matched, skipped: r.skipped } };
    }
    case "note": {
      const r = await setAdminNote(db, body.orderId, body.note);
      return r.ok ? { status: 200, body: {} } : reply(r);
    }
    case "notice": {
      const r = await sendNotice(db, mail, { orderId: body.orderId, kind: body.kind, method: body.method, body: body.body }, now);
      if (!r.ok) return reply(r);
      return { status: 200, body: { ...(body.method === "email" ? { sent: true } : {}), at: r.at, ...(r.recorded === false ? { recorded: false } : {}) } };
    }
    case "archive": {
      const r = await archiveOrder(db, body.orderId, body.archived, now);
      return r.ok ? { status: 200, body: {} } : reply(r);
    }
    case "deleteOrder": {
      const r = await deleteOrder(db, body.orderId, now);
      return r.ok ? { status: 200, body: {} } : reply(r);
    }
    case "testMail": {
      const r = await sendTestMail(db, mail, now);
      return r.ok ? { status: 200, body: { sent: true } } : reply(r);
    }
    case "productSave": {
      const r = await saveProduct(db, { productId: body.productId, patch: body.patch }, now, by);
      return r.ok ? { status: 200, body: { changeId: r.changeId } } : reply(r);
    }
    case "productHistory": {
      const r = await listProductChanges(db, { productId: body.productId, limit: body.limit });
      return r.ok ? { status: 200, body: { changes: r.changes } } : reply(r);
    }
    case "productRevert": {
      const r = await revertProductChange(db, body.changeId, now, by);
      return r.ok ? { status: 200, body: {} } : reply(r);
    }
    case "refund": {
      const r = await addRefund(db, body.orderId, body, now);
      if (!r.ok) return reply(r);
      if (body.sendMail !== false && !r.duplicate) await autoSend(db, mail, { orderId: body.orderId, type: "refund", refundId: r.refundId }, now, mailTiming);
      return { status: 200, body: { refundId: r.refundId } };
    }
    case "refundCancel": {
      const r = await cancelRefund(db, body.orderId, body.refundId, now);
      return r.ok ? { status: 200, body: {} } : reply(r);
    }
    case "refundPreview": {
      const r = await previewRefund(db, { orderId: body.orderId, amount: body.amount, method: body.method, reason: body.reason, note: body.note }, now);
      return r.ok ? { status: 200, body: { subject: r.subject, text: r.text } } : reply(r);
    }
    case "orderPdf": {
      const r = await adminPdf(db, { orderId: body.orderId, kind: body.kind, fresh: body.fresh }, now);
      if (!r.ok) return reply(r);
      const { ok: _ok, ...file } = r;
      return { status: 200, body: file };
    }
    case "mailSettings":
      return { status: 200, body: await getMailSettings(db, mail) };
    case "setMailSettings": {
      const r = await setMailSettings(db, body.enabled, now);
      return r.ok ? { status: 200, body: { enabled: r.enabled } } : reply(r);
    }
    case "mailPreview": {
      const r = previewMail({ type: body.type, lang: body.lang, method: body.method, now });
      return r.ok ? { status: 200, body: { subject: r.subject, text: r.text } } : reply(r);
    }
    case "resendMail": {
      const r = await resendMail(db, mail, { orderId: body.orderId, type: body.type, refundId: body.refundId }, now, mailTiming);
      if (!r.ok) return reply(r);
      return { status: 200, body: { sent: true, at: now, ...(r.recorded === false ? { recorded: false } : {}) } };
    }
    default:
      return { status: 400, body: errorBody("bad_action") };
  }
};

export const handle = createAdminHandler({ getDb: defaultGetDb, getAuth: defaultGetAuth });
export default vercelHandler(handle);
