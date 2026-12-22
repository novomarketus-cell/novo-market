// The automatic customer mails (order, receipt, shipped, payment not found, method changed, refund): claim, send, record.
// Every call happens after the order change is committed, outside its transaction. The record on the order,
// autoMail.<type> = { state: "sending" | "sent" | "failed" | "limit", at, reason?, for? }, is claimed as "sending"
// before the mail goes out so that two requests send one mail. It never holds the text or an address, and writing
// it touches nothing else (updatedAt, status, stock and money stay). The browser cannot read settings/mail
// (firestore.rules closes it); the admin page goes through /api/admin.
import { autoMailContent, sampleOrder } from "./mailTemplates.js";
import { validEmail } from "./notices.js";
import { makeOrderPdf, savePdf, withConfirmedAt } from "./orderFiles.js";
import { PDF_KINDS, pdfFileName } from "../src/orderPdfRules.js";
import { safeId } from "./store.js";
import { ratesInTx, LIMITS, ALL_MAIL_KEY } from "./rateLimit.js";
import { AUTO_TYPES, MARKS, autoMailFits, autoMailState, recordKey } from "../src/autoMailRules.js";
import { cleanRefund } from "./refunds.js";
import { METHODS } from "../src/fulfill.js";

export const AUTO_TIMEOUT_MS = 4000;  // one automatic mail
export const BATCH_BUDGET_MS = 6000;  // all shipping mails of one tracking upload
const REQUEST_MS = 10000;             // no new mail is started this long after the request began (the function has 15 s)
export const PDF_TIMEOUT_MS = 1500;   // making a mail's PDF, and again keeping it
const DAY_MS = 86400000;
const isType = type => AUTO_TYPES.includes(type) || type === "refund";
const SETTINGS = "settings/mail";

const fail = (code, detail) => (detail === undefined ? { ok: false, code } : { ok: false, code, detail });
const millis = t => (t && typeof t.toMillis === "function" ? t.toMillis() : t);
const logError = e => console.error("auto mail:", (e && (e.code || e.name)) || typeof e);

const enabled = async db => (await db.doc(SETTINGS).get()).data()?.auto !== false;

export const getMailSettings = async (db, mail) => ({ enabled: await enabled(db), ready: mail.ready() });

export const setMailSettings = async (db, on, now) => {
  if (typeof on !== "boolean") return fail("bad_input", { field: "enabled" });
  await db.doc(SETTINGS).set({ auto: on, updatedAt: now }, { merge: true });
  return { ok: true, enabled: on };
};

// The refund mail as it would read for this order, before anything is recorded.
export const previewRefund = async (db, { orderId, ...fields } = {}, now) => {
  if (!safeId(orderId)) return fail("not_found");
  const c = cleanRefund(fields);
  if (!c.ok) return c;
  const snap = await db.doc(`orders/${orderId}`).get();
  if (!snap.exists) return fail("not_found");
  return { ok: true, ...autoMailContent("refund", snap.data(), { ...c.fields, at: now }) };
};

export const previewMail = ({ type, lang, method = "delivery", now }) => {
  if (!AUTO_TYPES.includes(type)) return fail("bad_input", { field: "type" });
  if (!["ko", "en"].includes(lang)) return fail("bad_input", { field: "lang" });
  if (!(type === "methodChanged" ? [...METHODS, "bring"] : ["delivery", "buena_park", "irvine_pickup"]).includes(method)) return fail("bad_input", { field: "method" });
  return { ok: true, ...autoMailContent(type, sampleOrder({ type, lang, method, now })) };
};

const rateKeys = (type, email, manual) => [
  [ALL_MAIL_KEY, LIMITS.mailPerDay],
  ...(type === "order" && !manual
    ? [["mail:order:day", LIMITS.orderMailPerDay], [`mail:order:to:${email.toLowerCase()}`, LIMITS.orderMailPerTo]]
    : []),
  // The same cap per address for the repeatable mails, each on its own counter so that order mails do not use it up.
  ...((MARKS[type] || type === "refund") && !manual ? [[`mail:${type}:to:${email.toLowerCase()}`, LIMITS.orderMailPerTo]] : []),
];

// Decides in one transaction whether this mail goes out now, and marks it "sending" if so.
const claim = (db, ref, mail, { type, refundId, manual, outOfTime }, now) => db.runTransaction(async tx => {
  const snap = await tx.get(ref);
  if (!snap.exists) return fail("not_found");
  const data = snap.data();
  const order = { ...data, payDeadline: millis(data.payDeadline) };
  if (!autoMailFits(order, type, refundId)) return fail("bad_transition");
  if (!validEmail(order.email)) return fail("no_email");
  const state = autoMailState(order, type, now, refundId);
  if (state === "sent") return fail("already_sent");
  if (state === "sending") return fail("in_progress");
  // Anyone can repeat a "create" request: the order mail is tried automatically only once.
  if (!manual && type === "order" && order.autoMail?.order) return fail("already_tried");
  // Which not-found (or method change) this record is for: one mail each, and the next time it goes out again.
  const mark = MARKS[type] ? { for: order[MARKS[type]] } : {};
  const write = record => tx.update(ref, { [`autoMail.${recordKey(type, refundId)}`]: { ...record, ...mark } });
  const refuse = (code, record) => { write(record); return fail(code); };
  if (outOfTime) return refuse("out_of_time", { state: "failed", at: now, reason: "time" });
  if (!mail.ready()) return manual ? fail("email_not_configured") : refuse("email_not_configured", { state: "failed", at: now, reason: "not_configured" });
  const rates = await ratesInTx(tx, db, rateKeys(type, order.email, manual), DAY_MS, now);
  if (!rates.allowed) return refuse("rate_limited", { state: "limit", at: now });
  rates.commit();
  write({ state: "sending", at: now });
  return { ok: true, order, mark };
});

// The mailer has its own time limit; this one holds even if the request ignores it.
const within = (promise, ms, onLate = { ok: false, code: "email_failed", detail: { timeout: true } }) => {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => resolve(onLate), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

// The PDF is an extra: whatever goes wrong with it, the mail and the order go on as they are.
const extra = async (work, ms) => {
  try { return await within(Promise.resolve().then(work), ms, null); } catch (e) { logError(e); return null; }
};

const reasonOf = r => (r.code === "email_not_configured" ? "not_configured"
  : r.detail?.timeout ? "timeout" : r.detail?.status ? `http_${r.detail.status}` : "no_answer");

const send = async (db, mail, { orderId, type, refundId, manual = false, outOfTime = false, timeoutMs, pdf = {} }, now) => {
  if (!safeId(orderId)) return fail("not_found");
  const ref = db.doc(`orders/${orderId}`);
  const claimed = await claim(db, ref, mail, { type, refundId, manual, outOfTime }, now);
  if (!claimed.ok) return claimed;
  const { make = makeOrderPdf, save = savePdf, timeoutMs: pdfMs = PDF_TIMEOUT_MS } = pdf;
  const bytes = PDF_KINDS.includes(type) ? await extra(async () => make(type, await withConfirmedAt(db, orderId, type, claimed.order), now), pdfMs) : null;
  let sent;
  try {
    const { subject, text } = autoMailContent(type, claimed.order, claimed.order.refunds?.find(r => r.id === refundId));
    const attachments = bytes ? [{ filename: pdfFileName(type, claimed.order.orderNum), content: bytes.toString("base64") }] : null;
    const message = { to: claimed.order.email, subject, text, ...(attachments ? { attachments } : {}), ...(timeoutMs ? { timeoutMs } : {}) };
    sent = await (timeoutMs ? within(mail.send(message), timeoutMs) : mail.send(message));
  } catch {
    sent = { ok: false, code: "email_failed" };
  }
  const record = sent.ok ? { state: "sent", at: now } : { state: "failed", at: now, reason: reasonOf(sent) };
  // If this write fails the record stays "sending", which reads as "not sent" after two minutes.
  let recorded = true;
  try { await ref.update({ [`autoMail.${recordKey(type, refundId)}`]: { ...record, ...claimed.mark } }); } catch (e) { recorded = false; logError(e); }
  // Kept exactly as it was mailed.
  if (sent.ok && bytes) await extra(() => save(db, orderId, { kind: type, data: bytes, now, sent: true }), pdfMs);
  return sent.ok ? { ok: true, ...(recorded ? {} : { recorded: false }) } : fail(sent.code, sent.detail);
};

// The owner's "send again": not held back by the switch or the order-mail limits, only by the day's total.
export const resendMail = async (db, mail, { orderId, type, refundId } = {}, now, { pdf } = {}) => {
  if (!isType(type) || (type === "refund" && typeof refundId !== "string")) return fail("bad_input", { field: "type" });
  return send(db, mail, { orderId, type, refundId, manual: true, pdf }, now);
};

// One automatic mail; true if it went out. Never throws: the order change it follows has already happened.
export const autoSend = async (db, mail, { orderId, type, refundId }, now, { timeoutMs = AUTO_TIMEOUT_MS, pdf } = {}) => {
  try {
    if (await enabled(db)) return (await send(db, mail, { orderId, type, refundId, timeoutMs, pdf }, now)).ok;
  } catch (e) { logError(e); }
  return false;
};

// Several, one after another (Resend limits requests per second). Past the time budget nothing more is sent;
// the rest are recorded as failed for lack of time so the owner can send them by hand. Never throws.
export const autoSendBatch = async (db, mail, orderIds, type, now, { timeoutMs = AUTO_TIMEOUT_MS, budgetMs = BATCH_BUDGET_MS, spentMs = 0 } = {}) => {
  try {
    if (!orderIds?.length || !(await enabled(db))) return;
    const start = Date.now();
    const budget = Math.min(budgetMs, Math.max(0, REQUEST_MS - spentMs));
    let next = 0;
    for (; next < orderIds.length && Date.now() - start < budget; next += 1) {
      try { await send(db, mail, { orderId: orderIds[next], type, timeoutMs }, now); } catch (e) { logError(e); }
    }
    for (; next < orderIds.length; next += 10) {
      await Promise.all(orderIds.slice(next, next + 10).map(orderId => send(db, mail, { orderId, type, outOfTime: true }, now).catch(logError)));
    }
  } catch (e) { logError(e); }
};
