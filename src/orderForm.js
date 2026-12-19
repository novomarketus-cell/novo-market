// Pure helpers for placing an order from the customer page: the request id that survives retries, the email check,
// the request body, and the sorting of server failures. No React, no Firebase.

const ID_OK = /^[A-Za-z0-9-]{16,64}$/;

// 16 to 64 letters, digits and dashes. crypto.randomUUID only exists on secure pages, so fall back to random bytes.
export const makeRequestId = (c = globalThis.crypto) => {
  try {
    if (c && typeof c.randomUUID === "function") { const id = c.randomUUID(); if (ID_OK.test(id)) return id; }
    if (c && typeof c.getRandomValues === "function") {
      const id = [...c.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
      if (ID_OK.test(id)) return id;
    }
  } catch (e) { /* fall through */ }
  let id = "";
  while (id.length < 32) id += Math.random().toString(16).slice(2);
  return id.slice(0, 32);
};

// The same rule as the server's (server/lifecycle.js cleanInput).
export const isEmail = v => { const e = typeof v === "string" ? v.trim() : ""; return e.length > 0 && e.length <= 120 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); };

// What POST /api/order create takes. requestId is added by the caller (see keepRequestId).
export const createPayload = ({ lines, info, deliveryMethod, coupon, lang, expectedTotal, requestId }) => ({
  name: info.name, phone: info.phone, email: String(info.email || "").trim(), igHandle: info.ig || "",
  deliveryMethod, address: info.addr || "", city: info.city || "", state: info.state || "", zip: info.zip || "", gateCode: info.gateCode || "",
  lang, promoCode: coupon && coupon.code ? coupon.code : "", expectedTotal, lines,
  ...(requestId ? { requestId } : {}),
});

// One request id per distinct order: pressing "Place order" again after a failure reuses it (so a first try that did reach
// the server is not ordered twice), while a changed cart or form gets a new one (the server hands back the old order for a reused id).
// prev: { sig, id } or null. Returns the { sig, id } to use and keep.
export const keepRequestId = (prev, payload, make = makeRequestId) => {
  const { expectedTotal, requestId, lang, ...rest } = payload;
  // Only what makes a different order counts: the language and the fields the server drops for this delivery method do not.
  const m = rest.deliveryMethod;
  if (m === "buena_park") { rest.address = ""; rest.city = ""; rest.state = ""; }
  if (m !== "delivery") rest.zip = "";
  if (m !== "irvine") rest.gateCode = "";
  const sig = JSON.stringify(rest);
  return prev && prev.sig === sig ? prev : { sig, id: make() };
};

// A failed call as the kind of message to show.
export const failKind = e => {
  const code = e && e.code;
  if (["out_of_stock", "total_changed", "too_many_open", "rate_limited", "bad_promo", "promo_min_order", "unknown_product", "min_qty", "network", "not_configured"].includes(code)) return code;
  if (code === "unknown_variant") return "unknown_product";
  if (code === "bad_input") return e.detail && e.detail.field === "email" ? "bad_email" : "bad_input";
  return "generic";
};
