import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRequestId, keepRequestId, isEmail, createPayload, failKind, igHandleOf } from "../src/orderForm.js";

const OK_ID = /^[A-Za-z0-9-]{16,64}$/;
const info = { name: "JANE KIM", phone: "(714) 555-0100", email: " Jane@Example.com ", ig: "jane.kim", addr: "1 MAIN ST", city: "IRVINE", state: "CA", zip: "92618", gateCode: "#1", payId: "@x" };
const lines = [{ id: "p1", qty: 2 }, { id: "p2", variant: "Apple", qty: 1 }];
const base = { lines, info, deliveryMethod: "delivery", coupon: null, lang: "en", expectedTotal: 25.5 };

test("makeRequestId always fits the server's 16-64 letters, digits and dashes", () => {
  assert.match(makeRequestId(), OK_ID);
  assert.match(makeRequestId({ randomUUID: () => "123e4567-e89b-12d3-a456-426614174000" }), OK_ID);
  assert.match(makeRequestId({ getRandomValues: a => { a.fill(171); return a; } }), OK_ID); // no randomUUID: an insecure page
  assert.match(makeRequestId(null), OK_ID); // no crypto at all
  assert.notEqual(makeRequestId(null), makeRequestId(null));
});

test("keepRequestId keeps the id for the same order and makes a new one when the order changes", () => {
  let n = 0; const make = () => `id-${++n}`.padEnd(20, "0");
  const a = keepRequestId(null, createPayload(base), make);
  assert.equal(keepRequestId(a, createPayload(base), make).id, a.id); // pressed again after a network failure
  assert.equal(keepRequestId(a, createPayload({ ...base, expectedTotal: 30 }), make).id, a.id); // a new total alone is the same order
  assert.notEqual(keepRequestId(a, createPayload({ ...base, lines: [{ id: "p1", qty: 3 }] }), make).id, a.id);
  assert.notEqual(keepRequestId(a, createPayload({ ...base, info: { ...info, city: "TUSTIN" } }), make).id, a.id);
  assert.notEqual(keepRequestId(a, createPayload({ ...base, coupon: { code: "TEST10" } }), make).id, a.id);
});

test("keepRequestId ignores the language and the fields the server drops, so a retry in another language is the same order", () => {
  let n = 0; const make = () => `id-${++n}`.padEnd(20, "0");
  const a = keepRequestId(null, createPayload(base), make);
  assert.equal(keepRequestId(a, createPayload({ ...base, lang: "ko" }), make).id, a.id);
  const pickup = { ...base, deliveryMethod: "buena_park" };
  const b = keepRequestId(null, createPayload(pickup), make);
  for (const change of [{ addr: "9 OTHER ST" }, { city: "TUSTIN" }, { state: "NV" }, { zip: "90001" }, { gateCode: "#9" }])
    assert.equal(keepRequestId(b, createPayload({ ...pickup, info: { ...info, ...change } }), make).id, b.id, JSON.stringify(change));
  assert.notEqual(keepRequestId(b, createPayload({ ...pickup, info: { ...info, name: "OTHER" } }), make).id, b.id); // a name still counts
  const irvine = { ...base, deliveryMethod: "irvine" };
  const c = keepRequestId(null, createPayload(irvine), make);
  assert.equal(keepRequestId(c, createPayload({ ...irvine, info: { ...info, zip: "90001" } }), make).id, c.id);
  assert.notEqual(keepRequestId(c, createPayload({ ...irvine, info: { ...info, gateCode: "#9" } }), make).id, c.id);
});

test("isEmail matches the server's rule", () => {
  for (const ok of ["a@b.co", " Jane@Example.com ", "a.b+c@d.e.f"]) assert.equal(isEmail(ok), true, ok);
  for (const bad of ["", "a@b", "a b@c.d", "@b.c", "a@.c", "a@b.", `${"x".repeat(116)}@b.co`, null, undefined, 5]) assert.equal(isEmail(bad), false, String(bad));
});

test("createPayload sends only what the server takes: trimmed email, the coupon's code, no payment id", () => {
  const p = createPayload(base);
  assert.deepEqual(p, { name: "JANE KIM", phone: "(714) 555-0100", email: "Jane@Example.com", igHandle: "jane.kim", deliveryMethod: "delivery", address: "1 MAIN ST", city: "IRVINE", state: "CA", zip: "92618", gateCode: "#1", lang: "en", promoCode: "", expectedTotal: 25.5, lines });
  assert.equal(createPayload({ ...base, coupon: { code: "TEST10", type: "percent", value: 10, minOrder: 0 } }).promoCode, "TEST10");
  assert.ok(!("payId" in p) && !("requestId" in p));
  assert.equal(createPayload({ ...base, requestId: "abc" }).requestId, "abc");
});

test("failKind names what to tell the customer", () => {
  const e = (code, status = 409, detail) => ({ code, status, detail });
  for (const c of ["out_of_stock", "total_changed", "too_many_open", "rate_limited", "bad_promo", "promo_min_order", "unknown_product", "network", "not_configured"]) assert.equal(failKind(e(c)), c);
  assert.equal(failKind(e("unknown_variant")), "unknown_product");
  assert.equal(failKind(e("bad_input", 400, { field: "email" })), "bad_email");
  assert.equal(failKind(e("bad_input", 400, { field: "zip" })), "bad_input");
  assert.equal(failKind(e("min_qty")), "min_qty");
  assert.equal(failKind(e("pack_step")), "pack_step");
  for (const c of ["server", "busy", "needs_review", "weird"]) assert.equal(failKind(e(c)), "generic");
  assert.equal(failKind(null), "generic");
});

import { checkoutErrors, firstErrorField } from "../src/orderForm.js";
test("checkoutErrors: marks each empty or wrong field, by delivery method", () => {
  const ok = { name: "JANE", phone: "(714) 555-0100", email: "a@b.co", addr: "1 MAIN", city: "LA", state: "CA", zip: "90001", gateCode: "" };
  assert.deepEqual(checkoutErrors(ok, "delivery"), {});
  assert.deepEqual(checkoutErrors({ name: "J", phone: "7145550100", email: "a@b.co" }, "buena_park"), {});
  assert.deepEqual(checkoutErrors({ name: " ", phone: "123", email: "nope", addr: "", city: "", state: "", zip: "9" }, "delivery"),
    { name: "name", phone: "phone", email: "email", addr: "addr", city: "city", state: "state", zip: "zip" });
  assert.deepEqual(checkoutErrors({ ...ok, name: "", zip: "" }, "buena_park"), { name: "name" });
  assert.deepEqual(checkoutErrors({ ...ok, zip: "" }, "irvine"), { gateCode: "gateCode" });
  assert.equal(firstErrorField({ zip: "zip", phone: "phone" }), "phone");
  assert.equal(firstErrorField({}), null);
});

test("addr2 goes in the payload for shipping only when typed, and a different apt is a different order", () => {
  const withApt = { ...base, info: { ...info, addr2: "APT 204" } };
  assert.equal(createPayload(withApt).addr2, "APT 204");
  assert.equal("addr2" in createPayload(base), false); // empty or missing: the field is not sent
  assert.equal("addr2" in createPayload({ ...withApt, info: { ...info, addr2: "" } }), false);
  assert.equal("addr2" in createPayload({ ...withApt, deliveryMethod: "buena_park" }), false); // pickup has no address
  let n = 0; const make = () => `id-${++n}`.padEnd(20, "0");
  const a = keepRequestId(null, createPayload(withApt), make);
  assert.equal(keepRequestId(a, createPayload(withApt), make).id, a.id);
  assert.notEqual(keepRequestId(a, createPayload({ ...base, info: { ...info, addr2: "APT 205" } }), make).id, a.id);
  const p = { ...withApt, deliveryMethod: "buena_park" };
  const b = keepRequestId(null, createPayload(p), make);
  assert.equal(keepRequestId(b, createPayload({ ...p, info: { ...info, addr2: "APT 9" } }), make).id, b.id);
});

test("igHandleOf keeps only the Instagram username", () => {
  const cases = [
    ["jane.kim", "jane.kim"], ["jane_kim99", "jane_kim99"], ["", ""],
    ["@", ""], ["@jane.kim", "jane.kim"], ["@@jane.kim", "jane.kim"], [" @ jane.kim ", "jane.kim"],
    ["https://www.instagram.com/jane.kim", "jane.kim"],
    ["https://www.instagram.com/jane.kim/", "jane.kim"],
    ["https://instagram.com/jane.kim?igsh=MWQ1ZGUxMzBkMA==", "jane.kim"],
    ["https://www.instagram.com/jane.kim/?utm_source=qr&hl=ko", "jane.kim"],
    ["instagram.com/jane.kim#x", "jane.kim"], ["WWW.INSTAGRAM.COM/jane.kim/", "jane.kim"],
    ["https://m.instagram.com/@jane.kim", "jane.kim"], ["http://instagr.am/jane.kim", "jane.kim"],
    ["https://www.instagram.com/_u/jane.kim/", "jane.kim"],
    ["https://www.instagram.com/stories/jane.kim/3141592/", "jane.kim"],
    ["https://www.instagram.com/p/Cx12abc/", ""], ["https://www.instagram.com/reel/Cx12abc/", ""],
    ["https://www.instagram.com/", ""], [undefined, ""], [null, ""],
  ];
  for (const [input, want] of cases) assert.equal(igHandleOf(input), want, String(input));
});

test("igHandleOf leaves a link typed one key at a time as just the username", () => {
  for (const full of ["@jane.kim", "https://www.instagram.com/jane.kim", "instagram.com/jane.kim/"]) {
    let box = "";
    for (const ch of full) box = igHandleOf(box + ch);
    assert.equal(box, "jane.kim", full);
  }
});
