// Planners for the refund record (../src/refunds.js). Pure, like ./lifecycle.js; the store runs them in one
// transaction. They write order.refunds and one history event, nothing else: no updatedAt, money, stock or status.
// The typed note is kept on the order only, never in the history.
import { eventOf } from "./lifecycle.js";
import { REFUND_METHODS, REFUND_REASONS, REFUND_NOTE_MAX, MAX_REFUNDS, allRefunds, wasPaid, refundableLeft, cents } from "../src/refunds.js";

const fail = (code, detail) => (detail === undefined ? { ok: false, code } : { ok: false, code, detail });
const bad = field => fail("bad_input", { field });
export const oneLineNote = v => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

// The fields of a refund as typed, checked. -> { ok, fields: { amount, method, reason, note? } }
export const cleanRefund = payload => {
  const p = payload || {};
  const amount = p.amount;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - cents(amount)) > 1e-6) return bad("amount");
  if (!REFUND_METHODS.includes(p.method)) return bad("method");
  if (!REFUND_REASONS.includes(p.reason)) return bad("reason");
  const note = p.reason === "other" ? oneLineNote(p.note) : "";
  if (p.reason === "other" && (!note || note.length > REFUND_NOTE_MAX)) return bad("note");
  return { ok: true, fields: { amount: cents(amount) / 100, method: p.method, reason: p.reason, ...(note ? { note } : {}) } };
};

const event = (order, type, r, now) => eventOf(now, "admin", type, order.status, order.status, { amount: r.amount, method: r.method, reason: r.reason });

// payload.requestId names this one refund: sent twice (double tap, lost answer) it is recorded once.
export const planRefund = (order, payload, now) => {
  const id = payload?.requestId;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{16,64}$/.test(id)) return bad("requestId");
  const c = cleanRefund(payload);
  if (!c.ok) return c;
  const list = allRefunds(order);
  const same = list.find(r => r.id === id);
  if (same) {
    const equal = ["amount", "method", "reason", "note"].every(k => same[k] === c.fields[k]);
    return equal && same.canceledAt == null ? { ok: true, duplicate: true, refund: same } : fail("request_reused");
  }
  if (!wasPaid(order)) return fail("not_paid");
  const left = refundableLeft(order);
  if (cents(c.fields.amount) > cents(left)) return fail("over_total", { left });
  if (list.length >= MAX_REFUNDS) return fail("refund_limit");
  const refund = { id, ...c.fields, at: now };
  return { ok: true, refund, patch: { refunds: [...list, refund] }, events: [event(order, "refund", refund, now)] };
};

export const planRefundCancel = (order, refundId, now) => {
  const list = allRefunds(order);
  const found = list.find(r => r.id === refundId);
  if (!found) return fail("not_found");
  if (found.canceledAt != null) return { ok: true, duplicate: true };
  return { ok: true, patch: { refunds: list.map(r => (r.id === refundId ? { ...r, canceledAt: now } : r)) }, events: [event(order, "refundCancel", found, now)] };
};
