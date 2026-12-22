// Owner-only order extras that never touch money, stock or status: the private note, the notice record
// (what was sent, never the text), the archive flag, and the check for a permanent delete.
// Pure planners like ./lifecycle.js: plain objects in, what to write out. None of them sets updatedAt:
// the admin screens read updatedAt as "when payment was confirmed / when I Paid was pressed".
// Nothing here may ever reach a customer: publicView in ./lifecycle.js is a whitelist and does not list these fields.

import { allRefunds } from "../src/refunds.js";

export const MAX_NOTE = 500;
export const MAX_NOTICES = 50;
export const NOTICE_KINDS = ["pay", "ship"];
export const NOTICE_METHODS = ["email", "copy"];
// A notice only fits an order in the state it is about: payment reminders for unpaid orders, shipping notes for paid, unshipped ones.
const NOTICE_STATUS = { pay: ["pending_payment"], ship: ["confirmed", "preparing"] };
export const ARCHIVABLE = ["delivered", "cancelled"];
// Events that show money may have moved: an order with one of these is never deleted.
const PAYMENT_TRACES = ["paid", "confirm", "revive", "prepare", "ship", "deliver"];

const fail = (code, detail) => (detail === undefined ? { ok: false, code } : { ok: false, code, detail });
const bad = field => fail("bad_input", { field });

// { ok, patch } — an empty note removes the field.
export const planNote = (order, raw) => {
  if (typeof raw !== "string") return bad("note");
  const note = raw.trim();
  if (note.length > MAX_NOTE) return bad("note");
  return { ok: true, note };
};

export const planArchive = (order, archived, now) => {
  if (typeof archived !== "boolean") return bad("archived");
  if (!archived) return { ok: true, patch: { archived: false, archivedAt: null } };
  if (!ARCHIVABLE.includes(order.status)) return fail("bad_transition");
  return { ok: true, patch: { archived: true, archivedAt: now } };
};

// Whether a notice of this kind fits the order's status right now.
export const noticeFits = (order, kind) => !!NOTICE_STATUS[kind] && NOTICE_STATUS[kind].includes(order.status);

// The notices list with one more row: kind, method, time. Never the text, address or any contact detail.
export const planNotice = (order, kind, method, now) => {
  if (!NOTICE_KINDS.includes(kind)) return bad("kind");
  if (!NOTICE_METHODS.includes(method)) return bad("method");
  if (!noticeFits(order, kind)) return fail("bad_transition");
  const prev = Array.isArray(order.notices) ? order.notices : [];
  return { ok: true, patch: { notices: [...prev, { kind, method, at: now }].slice(-MAX_NOTICES) } };
};

// A cancelled order with no payment trace at all: still unpaid, no sender or payment method ever entered,
// no stock held, and an order history without a "paid", "confirm", ... event. eventTypes: the types of its events.
export const planDelete = (order, eventTypes) => {
  if (allRefunds(order).length) return fail("not_deletable"); // a money record, cancelled ones too
  if (order.status !== "cancelled") return fail("not_deletable");
  if (order.paymentStatus !== "unpaid") return fail("not_deletable");
  if (order.senderName || order.paymentMethod || order.stockDeducted === true) return fail("not_deletable");
  if ((eventTypes || []).some(t => PAYMENT_TRACES.includes(t))) return fail("not_deletable");
  return { ok: true };
};
