// The automatic customer mails: which one fits an order and how its record reads.
// Pure and shared: the server decides with it what may be sent, the admin screens what to show.
// order.autoMail.<type> = { state: "sending" | "sent" | "failed" | "limit", at, reason?, for? } — never a text or an address.
// "notFound" and "methodChanged" (the owner changed how the order is handed over) can happen several times on one
// order: order.notFoundAt / methodChangedAt marks the latest time, and the record's "for" says which time it was written for.
import { CHANGEABLE, fulfillMethodOf } from "./fulfill.js";
import { activeRefunds } from "./refunds.js";

export const AUTO_TYPES = ["order", "receipt", "shipped", "notFound", "methodChanged"];
// Mails about something that can happen again: the order field with the latest time it did.
export const MARKS = { notFound: "notFoundAt", methodChanged: "methodChangedAt" };
// A "sending" record older than this belongs to a server run that died: it counts as not sent.
export const SENDING_FRESH_MS = 120000;

const STATUSES = {
  order: ["pending_payment"],
  receipt: ["confirmed", "preparing", "shipped", "delivered"],
  shipped: ["shipped", "delivered"],
  notFound: ["pending_payment"],
  methodChanged: CHANGEABLE,
};

export const trackUrl = num => {
  const n = String(num ?? "").trim();
  return n.toUpperCase().startsWith("1Z") ? `https://www.ups.com/track?tracknum=${n}`
    : n.length >= 20 ? `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`
      : `https://www.fedex.com/fedextrack/?trknbr=${n}`;
};

// Where a mail's record lives under order.autoMail. A refund mail ("refund", one per refund record) is not in
// AUTO_TYPES: it is named by the refund's id.
export const recordKey = (type, refundId) => (type === "refund" ? `refund_${refundId}` : type);

export const autoMailFits = (order, type, refundId) => {
  if (type === "refund") return activeRefunds(order).some(r => r.id === refundId);
  if (!order || !AUTO_TYPES.includes(type) || !STATUSES[type].includes(order.status)) return false;
  if (MARKS[type]) return order[MARKS[type]] != null;
  if (type !== "shipped") return true;
  // Pickup and local drop-off have no parcel. Old orders without the field were parcels.
  return fulfillMethodOf(order) === "delivery" && String(order.trackingNum ?? "").trim() !== "";
};

// null (never tried) | "sent" | "sending" | "failed" | "limit"
export const autoMailState = (order, type, now, refundId) => {
  const r = order && order.autoMail && order.autoMail[recordKey(type, refundId)];
  if (!r || (MARKS[type] && r.for !== order[MARKS[type]])) return null;
  // An order mail that went out before the link was reissued holds the old link: not sent for this one.
  if (type === "order" && r.state === "sent" && r.at < order.linkReissuedAt) return null;
  if (r.state === "sending") return now - r.at < SENDING_FRESH_MS ? "sending" : "failed";
  return r.state === "sent" || r.state === "limit" ? r.state : "failed";
};

// Mails that did not go out and can still be sent now. Refund mails carry the refund's id.
export const autoMailProblems = (order, now) => [
  ...AUTO_TYPES.map(type => ({ type })),
  ...activeRefunds(order).map(r => ({ type: "refund", refundId: r.id })),
]
  .map(p => ({ ...p, state: autoMailState(order, p.type, now, p.refundId) }))
  .filter(p => (p.state === "failed" || p.state === "limit") && autoMailFits(order, p.type, p.refundId) && !!order.email);

// The rows of an order's detail: every mail with a record, plus the one that belongs to the order's current step.
export const autoMailRows = (order, now) => AUTO_TYPES.map(type => {
  const state = autoMailState(order, type, now);
  const fits = autoMailFits(order, type) && !!order.email;
  const current = fits && (type !== "receipt" || order.status === "confirmed" || order.status === "preparing");
  if (state === null && !current) return null;
  return { type, state, at: order.autoMail?.[type]?.at ?? null, canSend: fits && state !== "sent" && state !== "sending" };
}).filter(Boolean);
