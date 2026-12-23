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

// What the Instagram box keeps: the username only. The "@" is drawn beside the box, so a typed or pasted "@", spaces,
// and a pasted profile link (instagram.com/name, with any slash or query) are cut down to the name. It runs on every
// key press too, so a half-typed "https://..." is left alone until the domain is complete.
export const igHandleOf = value => {
  let v = String(value || "").replace(/\s/g, "");
  const link = v.match(/(?:instagram\.com|instagr\.am)\/(.*)$/i);
  if (link) {
    const [first, second = ""] = link[1].split(/[?#]/)[0].split("/");
    v = /^(_u|stories)$/i.test(first) ? second : /^(p|reels?|tv|explore)$/i.test(first) ? "" : first;
  } else if (!/^https?:/i.test(v)) v = v.split(/[/?#]/)[0];
  return v.replace(/^@+/, "");
};

// The methods whose form has an apt line and a ZIP box.
export const hasZip = method => method === "delivery" || method === "irvine_pickup";
const hasApt = hasZip;

// What POST /api/order create takes. requestId is added by the caller (see keepRequestId).
export const createPayload = ({ lines, info, deliveryMethod, coupon, lang, expectedTotal, requestId }) => ({
  name: info.name, phone: info.phone, email: String(info.email || "").trim(), igHandle: info.ig || "",
  deliveryMethod, address: info.addr || "", ...(hasApt(deliveryMethod) && info.addr2 ? { addr2: info.addr2 } : {}), city: info.city || "", state: info.state || "", zip: info.zip || "", gateCode: info.gateCode || "",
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
  if (!hasApt(m)) delete rest.addr2;
  if (!hasZip(m)) rest.zip = "";
  if (m !== "irvine") rest.gateCode = "";
  const sig = JSON.stringify(rest);
  return prev && prev.sig === sig ? prev : { sig, id: make() };
};

// A failed call as the kind of message to show.
export const failKind = e => {
  const code = e && e.code;
  if (["out_of_stock", "total_changed", "too_many_open", "rate_limited", "bad_promo", "promo_min_order", "unknown_product", "min_qty", "pack_step", "network", "not_configured"].includes(code)) return code;
  if (code === "unknown_variant") return "unknown_product";
  if (code === "bad_input") return e.detail && e.detail.field === "email" ? "bad_email" : "bad_input";
  return "generic";
};

// Which order-form fields are empty or wrong, for the red note under each field. Returns { field: errorKey }, empty when the form is fine.
// The same rules as the "Place order" checks: a name, a 10-digit phone, an email, and for shipping a street, city, state and a 5-digit ZIP
// (Irvine pickup: the same as shipping; Irvine drop-off: street, city, state and gate code; Buena Park pickup: no address).
export const CHECKOUT_FIELD_ORDER = ["name", "phone", "email", "addr", "gateCode", "city", "state", "zip"];
export const checkoutErrors = (info, method) => {
  const e = {}; const s = k => String((info && info[k]) || "").trim();
  if (!s("name")) e.name = "name";
  if (s("phone").replace(/\D/g, "").length < 10) e.phone = "phone";
  if (!isEmail(info && info.email)) e.email = "email";
  if (hasZip(method) || method === "irvine") {
    if (!s("addr")) e.addr = "addr";
    if (!s("city")) e.city = "city";
    if (!s("state")) e.state = "state";
  }
  if (hasZip(method) && s("zip").length < 5) e.zip = "zip";
  if (method === "irvine" && !s("gateCode")) e.gateCode = "gateCode";
  return e;
};
// The first wrong field in screen order, or null.
export const firstErrorField = errs => CHECKOUT_FIELD_ORDER.find(k => errs && errs[k]) || null;
