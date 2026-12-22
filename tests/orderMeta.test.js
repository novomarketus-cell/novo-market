import { test } from "node:test";
import assert from "node:assert/strict";
import { planNote, planArchive, planNotice, planDelete, noticeFits, MAX_NOTE, MAX_NOTICES } from "../server/orderMeta.js";
import { createMailer, noticeSubject, cleanBody, validEmail, MAX_BODY, FROM, REPLY_TO, TEST_MAIL_TO } from "../server/notices.js";

const now = 1_800_000_000_000;
const ord = over => ({ status: "pending_payment", paymentStatus: "unpaid", stockDeducted: true, email: "a@example.test", ...over });

test("note: trimmed, empty clears, over 500 characters or a non-string is bad_input", () => {
  assert.deepEqual(planNote(ord(), "  door code 1  "), { ok: true, note: "door code 1" });
  assert.deepEqual(planNote(ord(), ""), { ok: true, note: "" });
  assert.equal(planNote(ord(), undefined).code, "bad_input");
  assert.equal(planNote(ord(), null).code, "bad_input");
  assert.equal(planNote(ord(), "x".repeat(MAX_NOTE)).ok, true);
  assert.deepEqual(planNote(ord(), "x".repeat(MAX_NOTE + 1)), { ok: false, code: "bad_input", detail: { field: "note" } });
  assert.equal(planNote(ord(), 5).code, "bad_input");
});

test("archive: only delivered or cancelled orders; restoring works in any status; never touches updatedAt or status", () => {
  for (const s of ["pending_payment", "payment_submitted", "confirmed", "preparing", "shipped"])
    assert.deepEqual(planArchive(ord({ status: s }), true, now), { ok: false, code: "bad_transition" }, s);
  for (const s of ["delivered", "cancelled"]) {
    const r = planArchive(ord({ status: s }), true, now);
    assert.deepEqual(r, { ok: true, patch: { archived: true, archivedAt: now } });
    assert.ok(!("updatedAt" in r.patch) && !("status" in r.patch));
  }
  assert.deepEqual(planArchive(ord({ status: "confirmed", archived: true }), false, now), { ok: true, patch: { archived: false, archivedAt: null } });
  assert.equal(planArchive(ord(), "yes", now).code, "bad_input");
});

test("notice record holds kind, method and time only, and never changes updatedAt", () => {
  const r = planNotice(ord({ notices: [{ kind: "pay", method: "copy", at: 1 }] }), "pay", "email", now);
  assert.deepEqual(r.patch, { notices: [{ kind: "pay", method: "copy", at: 1 }, { kind: "pay", method: "email", at: now }] });
  assert.deepEqual(Object.keys(r.patch.notices[1]).sort(), ["at", "kind", "method"]);
  assert.ok(!("updatedAt" in r.patch));
});

test("notice: pay fits only unpaid orders, ship only confirmed or preparing ones", () => {
  assert.equal(noticeFits(ord({ status: "pending_payment" }), "pay"), true);
  for (const s of ["payment_submitted", "confirmed", "preparing", "shipped", "delivered", "cancelled"]) assert.equal(noticeFits(ord({ status: s }), "pay"), false, `pay/${s}`);
  for (const s of ["confirmed", "preparing"]) assert.equal(noticeFits(ord({ status: s }), "ship"), true, `ship/${s}`);
  for (const s of ["pending_payment", "payment_submitted", "shipped", "delivered", "cancelled"]) assert.equal(noticeFits(ord({ status: s }), "ship"), false, `ship/${s}`);
  assert.equal(planNotice(ord({ status: "confirmed" }), "pay", "email", now).code, "bad_transition");
  assert.equal(planNotice(ord(), "sms", "email", now).code, "bad_input");
  assert.equal(planNotice(ord(), "pay", "fax", now).code, "bad_input");
});

test("notice list keeps the newest 50 rows", () => {
  const many = Array.from({ length: MAX_NOTICES }, (_, i) => ({ kind: "pay", method: "copy", at: i }));
  const r = planNotice(ord({ notices: many }), "pay", "copy", now);
  assert.equal(r.patch.notices.length, MAX_NOTICES);
  assert.equal(r.patch.notices.at(-1).at, now);
  assert.equal(r.patch.notices[0].at, 1);
});

test("delete: only a cancelled order with no payment trace", () => {
  const ok = ord({ status: "cancelled", stockDeducted: false });
  assert.deepEqual(planDelete(ok, ["create", "cancel"]), { ok: true });
  assert.equal(planDelete(ok, []).ok, true);
  for (const s of ["pending_payment", "payment_submitted", "confirmed", "preparing", "shipped", "delivered"]) assert.equal(planDelete({ ...ok, status: s }, []).code, "not_deletable", s);
  assert.equal(planDelete({ ...ok, paymentStatus: "refund_needed" }, []).code, "not_deletable");
  assert.equal(planDelete({ ...ok, paymentStatus: "submitted" }, []).code, "not_deletable");
  assert.equal(planDelete({ ...ok, paymentStatus: undefined }, []).code, "not_deletable");
  assert.equal(planDelete({ ...ok, senderName: "SOMEONE" }, []).code, "not_deletable");
  assert.equal(planDelete({ ...ok, paymentMethod: "venmo" }, []).code, "not_deletable");
  assert.equal(planDelete({ ...ok, stockDeducted: true }, []).code, "not_deletable");
  for (const t of ["paid", "confirm", "revive", "prepare", "ship", "deliver"]) assert.equal(planDelete(ok, ["create", t, "cancel"]).code, "not_deletable", t);
});

// ---------- mailer (Resend is always a fake here) ----------

const KEY = "re_test_FAKE_KEY_value";
const fakeFetch = (res, calls = []) => (url, init) => { calls.push({ url, init }); return typeof res === "function" ? res(url, init) : Promise.resolve(res); };

test("mailer without a key refuses before any request is made", async () => {
  const calls = [];
  for (const k of [undefined, "", "   "]) {
    const m = createMailer({ getKey: () => k, fetchImpl: fakeFetch({ ok: true, status: 200 }, calls) });
    assert.equal(m.ready(), false);
    assert.deepEqual(await m.send({ to: "a@example.test", subject: "s", text: "t" }), { ok: false, code: "email_not_configured" });
  }
  assert.equal(calls.length, 0);
});

test("mailer posts one mail to the Resend API with the fixed from and reply_to, key only in the header", async () => {
  const calls = [];
  const m = createMailer({ getKey: () => KEY, fetchImpl: fakeFetch({ ok: true, status: 200 }, calls) });
  assert.equal(m.ready(), true);
  assert.deepEqual(await m.send({ to: "buyer@example.test", subject: "Subj", text: "Body" }), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual(JSON.parse(calls[0].init.body), { from: "NOVO MARKET <orders@novomarket.us>", to: ["buyer@example.test"], reply_to: "novomarketus@gmail.com", subject: "Subj", text: "Body" });
  assert.ok(!calls[0].init.body.includes(KEY));
  assert.equal(FROM, "NOVO MARKET <orders@novomarket.us>");
  assert.equal(REPLY_TO, "novomarketus@gmail.com");
  assert.equal(TEST_MAIL_TO, "novomarketus@gmail.com");
});

test("a Resend error or a network failure is email_failed and the result never carries the key, text or address", async () => {
  for (const res of [{ ok: false, status: 422 }, { ok: false, status: 500 }, () => Promise.reject(new Error(`boom ${KEY} buyer@example.test`))]) {
    const m = createMailer({ getKey: () => KEY, fetchImpl: fakeFetch(res) });
    const r = await m.send({ to: "buyer@example.test", subject: "Subj", text: "Secret body" });
    assert.equal(r.ok, false);
    assert.equal(r.code, "email_failed");
    const s = JSON.stringify(r);
    for (const leak of [KEY, "buyer@example.test", "Secret body"]) assert.ok(!s.includes(leak), `leaked ${leak}`);
  }
});

test("subject is the server's: by kind and language, one line", () => {
  assert.equal(noticeSubject("pay", "ko", "N-1"), "[NOVO MARKET] 주문 N-1 입금 안내");
  assert.equal(noticeSubject("ship", "ko", "N-1"), "[NOVO MARKET] 주문 N-1 발송 안내");
  assert.equal(noticeSubject("pay", "en", "N-1"), "[NOVO MARKET] Payment reminder for order N-1");
  assert.equal(noticeSubject("ship", "en", "N-1"), "[NOVO MARKET] Shipping update for order N-1");
  assert.ok(!/[\r\n]/.test(noticeSubject("pay", "en", "N-1\r\nBcc: x@example.test")));
});

test("body: a trimmed non-empty string of at most 2000 characters", () => {
  assert.equal(cleanBody("  hi  "), "hi");
  assert.equal(cleanBody("x".repeat(MAX_BODY)).length, MAX_BODY);
  for (const bad of ["", "   ", "x".repeat(MAX_BODY + 1), 5, null, undefined, {}]) assert.equal(cleanBody(bad), null);
  assert.equal(validEmail("a@b.co"), true);
  for (const bad of ["", "a@b", "a b@c.co", null, "x".repeat(130) + "@b.co"]) assert.equal(validEmail(bad), false);
});
