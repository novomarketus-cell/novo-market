// The automatic customer mails: which one fits an order and how its record reads.
// Pure and shared: the server decides with it what may be sent, the admin screens what to show.
// order.autoMail.<type> = { state: "sending" | "sent" | "failed" | "limit", at, reason?, for? } — never a text or an address.
// "notFound" can happen several times on one order: order.notFoundAt marks the latest time the owner did not find
// the payment, and the record's "for" says which time it was written for.
export const AUTO_TYPES = ["order", "receipt", "shipped", "notFound"];
// A "sending" record older than this belongs to a server run that died: it counts as not sent.
export const SENDING_FRESH_MS = 120000;

const STATUSES = {
  order: ["pending_payment"],
  receipt: ["confirmed", "preparing", "shipped", "delivered"],
  shipped: ["shipped", "delivered"],
  notFound: ["pending_payment"],
};

export const trackUrl = num => {
  const n = String(num ?? "").trim();
  return n.toUpperCase().startsWith("1Z") ? `https://www.ups.com/track?tracknum=${n}`
    : n.length >= 20 ? `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`
      : `https://www.fedex.com/fedextrack/?trknbr=${n}`;
};

export const autoMailFits = (order, type) => {
  if (!order || !AUTO_TYPES.includes(type) || !STATUSES[type].includes(order.status)) return false;
  if (type === "notFound") return order.notFoundAt != null;
  if (type !== "shipped") return true;
  // Pickup and local drop-off have no parcel. Old orders without the field were parcels.
  return (order.deliveryMethod || "delivery") === "delivery" && String(order.trackingNum ?? "").trim() !== "";
};

// null (never tried) | "sent" | "sending" | "failed" | "limit"
export const autoMailState = (order, type, now) => {
  const r = order && order.autoMail && order.autoMail[type];
  if (!r || (type === "notFound" && r.for !== order.notFoundAt)) return null;
  // An order mail that went out before the link was reissued holds the old link: not sent for this one.
  if (type === "order" && r.state === "sent" && r.at < order.linkReissuedAt) return null;
  if (r.state === "sending") return now - r.at < SENDING_FRESH_MS ? "sending" : "failed";
  return r.state === "sent" || r.state === "limit" ? r.state : "failed";
};

// Mails that did not go out and can still be sent now.
export const autoMailProblems = (order, now) => AUTO_TYPES
  .map(type => ({ type, state: autoMailState(order, type, now) }))
  .filter(p => (p.state === "failed" || p.state === "limit") && autoMailFits(order, p.type) && !!order.email);

// The rows of an order's detail: every mail with a record, plus the one that belongs to the order's current step.
export const autoMailRows = (order, now) => AUTO_TYPES.map(type => {
  const state = autoMailState(order, type, now);
  const fits = autoMailFits(order, type) && !!order.email;
  const current = fits && (type !== "receipt" || order.status === "confirmed" || order.status === "preparing");
  if (state === null && !current) return null;
  return { type, state, at: order.autoMail?.[type]?.at ?? null, canSend: fits && state !== "sent" && state !== "sending" };
}).filter(Boolean);
