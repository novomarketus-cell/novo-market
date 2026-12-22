// Kept PDFs of an order: orders/{orderId}/files/{id} = { kind, createdAt, sentAt, data (bytes) }.
// Server only: no rule opens the subcollection to any browser. A copy is never overwritten: every mail and every
// "make a new one" adds a document. sentAt is set on the ones that went out by mail.
import { Timestamp } from "firebase-admin/firestore";
import { safeId } from "./store.js";
import { PDF_KINDS, canMakePdf, pdfFileName } from "../src/orderPdfRules.js";

export const MAX_PDFS = 40;           // per order, counted only against copies made on request
const MAX_BYTES = 900 * 1024;         // a Firestore document holds 1 MB

const fail = code => ({ ok: false, code });
const millis = t => (t && typeof t.toMillis === "function" ? t.toMillis() : t);

// A receipt says on which day the payment was confirmed: the newest "confirm" or "revive" event of the order.
// -> the order with confirmedAt (ms) set, or as it is when there is no such event or it cannot be read in time.
const EVENTS_TIMEOUT_MS = 600;
export const withConfirmedAt = async (db, orderId, kind, order, timeoutMs = EVENTS_TIMEOUT_MS) => {
  if (kind !== "receipt") return order;
  let timer;
  try {
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), timeoutMs); });
    const snap = await Promise.race([db.doc(`orders/${orderId}`).collection("events").get(), late]);
    const days = snap.docs.map(d => d.data())
      .filter(e => e.type === "confirm" || e.type === "revive")
      .map(e => millis(e.at))
      .filter(Number.isFinite);
    return days.length ? { ...order, confirmedAt: Math.max(...days) } : order;
  } catch (e) {
    console.error("order pdf events:", e?.code || e?.name || typeof e);
    return order;
  } finally {
    clearTimeout(timer);
  }
};

// The PDF code is loaded only when needed (./orderPdf.js).
export const makeOrderPdf = async (kind, order, now) => (await import("./orderPdf.js")).makePdf(kind, order, now);

// In a transaction with the order read, so that nothing is left behind by an order deleted meanwhile.
export const savePdf = async (db, orderId, { kind, data, now, sent = false }) => {
  if (data.length > MAX_BYTES) throw new Error("pdf too large");
  return db.runTransaction(async tx => {
    const ref = db.doc(`orders/${orderId}`);
    if (!(await tx.get(ref)).exists) return fail("not_found");
    const files = ref.collection("files");
    if (!sent && (await tx.get(files.select().limit(MAX_PDFS))).size >= MAX_PDFS) return fail("pdf_limit");
    const at = Timestamp.fromMillis(now);
    tx.create(files.doc(), { kind, createdAt: at, sentAt: sent ? at : null, data });
    return { ok: true };
  });
};

// The newest copy that was mailed; without one, the newest made.
const kept = async (ref, kind) => {
  const all = (await ref.collection("files").where("kind", "==", kind).get()).docs.map(d => d.data());
  const newest = list => list.sort((a, b) => millis(b.createdAt) - millis(a.createdAt))[0];
  return newest(all.filter(f => f.sentAt)) || newest(all) || null;
};

const answer = (kind, order, data, createdAt, sentAt) =>
  ({ ok: true, filename: pdfFileName(kind, order.orderNum), data: Buffer.from(data).toString("base64"), createdAt, sentAt });

// The owner's download. fresh: make a new one even though a copy is kept.
export const adminPdf = async (db, { orderId, kind, fresh } = {}, now) => {
  if (!PDF_KINDS.includes(kind)) return { ok: false, code: "bad_input", detail: { field: "kind" } };
  if (!safeId(orderId)) return fail("not_found");
  const ref = db.doc(`orders/${orderId}`);
  const snap = await ref.get();
  if (!snap.exists) return fail("not_found");
  const data = snap.data();
  const order = { ...data, payDeadline: millis(data.payDeadline) };
  if (fresh !== true) {
    const f = await kept(ref, kind);
    if (f) return answer(kind, order, f.data, millis(f.createdAt), millis(f.sentAt) ?? null);
  }
  if (!canMakePdf(order, kind)) return fail("no_pdf");
  let bytes;
  try {
    bytes = await makeOrderPdf(kind, await withConfirmedAt(db, orderId, kind, order), now);
  } catch (e) {
    console.error("order pdf:", e?.code || e?.name || typeof e);
    return fail("pdf_failed");
  }
  const saved = await savePdf(db, orderId, { kind, data: bytes, now });
  if (!saved.ok) return saved;
  return answer(kind, order, bytes, now, null);
};
