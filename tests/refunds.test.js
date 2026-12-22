// The record of money the shop sent back (the owner sends it by hand; the site only records and tells).
import { test } from "node:test";
import assert from "node:assert/strict";
import { wasPaid, activeRefunds, refundedTotal, refundableLeft, shippingRefundSuggestion } from "../src/refunds.js";
import { planRefund, planRefundCancel } from "../server/refunds.js";
import { publicView, planAdmin } from "../server/lifecycle.js";
import { planDelete } from "../server/orderMeta.js";
import { autoMailFits, autoMailState, autoMailProblems } from "../src/autoMailRules.js";
import { autoMailContent } from "../server/mailTemplates.js";
import { salesSummary, canDeleteOrder } from "../src/admin/adminLogic.js";

const NOW = Date.parse("2026-12-22T20:00:00Z"); // Dec 22 in Los Angeles
const order = over => ({
  status: "confirmed", paymentStatus: "confirmed", stockDeducted: true, deliveryMethod: "delivery", lang: "ko", orderNum: "NM-1", token: "t".repeat(43),
  items: [{ id: "puff", name: "Puff", price: 20, qty: 1 }], subtotal: 20, discount: 0, shipping: 9, total: 29,
  customer: { name: "TEST BUYER", zip: "92618" }, email: "a@example.test", createdAt: NOW - 3600000, updatedAt: NOW - 5000, ...over,
});
const form = over => ({ requestId: "req-0000000000000001", amount: 9, method: "zelle", reason: "shipping", ...over });
const add = (o, over, now = NOW) => {
  const r = planRefund(o, form(over), now);
  assert.ok(r.ok, JSON.stringify(r));
  return { ...o, ...r.patch };
};

test("paid once: a confirmed payment, also on a cancelled order; never an unpaid or submitted one", () => {
  for (const status of ["confirmed", "preparing", "shipped", "delivered"]) assert.equal(wasPaid(order({ status })), true, status);
  const cancelled = { ...order(), ...planAdmin(order(), "cancel", {}, { puff: { stock: 0 } }, NOW).patch };
  assert.equal(cancelled.paymentStatus, "refund_needed");
  assert.equal(wasPaid(cancelled), true);
  assert.equal(wasPaid(order({ status: "pending_payment", paymentStatus: "unpaid" })), false);
  assert.equal(wasPaid(order({ status: "payment_submitted", paymentStatus: "submitted" })), false);
  assert.equal(wasPaid(order({ status: "cancelled", paymentStatus: "submitted" })), false);
  assert.equal(wasPaid(order({ status: "shipped", paymentStatus: undefined })), true); // an old order without the field
  assert.equal(wasPaid(order({ status: "cancelled", paymentStatus: undefined })), false);
  assert.equal(planRefund(order({ status: "payment_submitted", paymentStatus: "submitted" }), form(), NOW).code, "not_paid");
});

test("a record is added and nothing else changes", () => {
  const r = planRefund(order(), form(), NOW);
  assert.deepEqual(Object.keys(r.patch), ["refunds"]);
  assert.deepEqual(r.patch.refunds, [{ id: "req-0000000000000001", amount: 9, method: "zelle", reason: "shipping", at: NOW }]);
  assert.deepEqual(r.events, [{ at: NOW, actor: "admin", type: "refund", from: "confirmed", to: "confirmed", detail: { amount: 9, method: "zelle", reason: "shipping" } }]);
});

test("the sum never passes the order total, counted in cents", () => {
  let o = order({ total: 0.3 });
  o = add(o, { amount: 0.1 });
  o = add(o, { amount: 0.2, requestId: "req-0000000000000002" });
  assert.equal(refundedTotal(o), 0.3);
  assert.equal(refundableLeft(o), 0);
  const over = planRefund(o, form({ amount: 0.01, requestId: "req-0000000000000003" }), NOW);
  assert.equal(over.code, "over_total");
  assert.deepEqual(over.detail, { left: 0 });
  assert.equal(planRefund(order(), form({ amount: 29.01 }), NOW).code, "over_total");
});

test("bad input", () => {
  for (const [over, field] of [[{ amount: 0 }, "amount"], [{ amount: -1 }, "amount"], [{ amount: "9" }, "amount"], [{ amount: 1.005 }, "amount"], [{ amount: NaN }, "amount"],
    [{ method: "cash" }, "method"], [{ reason: "x" }, "reason"], [{ reason: "other" }, "note"], [{ reason: "other", note: "  " }, "note"], [{ reason: "other", note: "가".repeat(101) }, "note"],
    [{ requestId: "short" }, "requestId"]]) {
    const r = planRefund(order(), form(over), NOW);
    assert.equal(r.code, "bad_input", JSON.stringify(over));
    assert.equal(r.detail.field, field, JSON.stringify(over));
  }
});

test("the same request twice is one record; the same id with other numbers is refused", () => {
  const o = add(order(), {});
  const again = planRefund(o, form(), NOW + 5);
  assert.equal(again.ok, true);
  assert.equal(again.duplicate, true);
  assert.equal(again.patch, undefined);
  assert.equal(planRefund(o, form({ amount: 1 }), NOW).code, "request_reused");
});

test("cancelling a record keeps the trace and frees the amount", () => {
  let o = add(order(), { amount: 29, reason: "cancel" });
  const r = planRefundCancel(o, "req-0000000000000001", NOW + 10);
  assert.deepEqual(r.events[0].detail, { amount: 29, method: "zelle", reason: "cancel" });
  assert.equal(r.events[0].type, "refundCancel");
  o = { ...o, ...r.patch };
  assert.equal(o.refunds.length, 1);
  assert.equal(o.refunds[0].canceledAt, NOW + 10);
  assert.deepEqual(activeRefunds(o), []);
  assert.equal(refundableLeft(o), 29);
  assert.equal(planRefundCancel(o, "req-0000000000000001", NOW + 20).patch, undefined);
  assert.equal(planRefundCancel(o, "nope", NOW).code, "not_found");
});

test("the shipping refund suggested after a switch: only paid parcel shipping, once", () => {
  const moved = order({ fulfillMethod: "irvine" });
  assert.equal(shippingRefundSuggestion(moved), 9);
  assert.equal(shippingRefundSuggestion(order()), 0);
  assert.equal(shippingRefundSuggestion(order({ shipping: 0, fulfillMethod: "irvine" })), 0);
  assert.equal(shippingRefundSuggestion(order({ deliveryMethod: "irvine", fulfillMethod: "buena_park" })), 0);
  assert.equal(shippingRefundSuggestion(add(moved, {})), 0);
  assert.equal(shippingRefundSuggestion(add(moved, { amount: 4 })), 5);
  assert.equal(shippingRefundSuggestion(add(moved, { amount: 25, reason: "soldout" })), 4);
});

test("the customer sees amount, method and time of the records that stand, nothing else", () => {
  let o = add(order(), { reason: "other", note: "secret words" });
  o = add(o, { amount: 1, requestId: "req-0000000000000002" });
  o = { ...o, ...planRefundCancel(o, "req-0000000000000002", NOW).patch };
  const v = publicView(o, NOW);
  assert.deepEqual(v.refunds, [{ amount: 9, method: "zelle", at: NOW }]);
  assert.equal(v.total, 29);
  assert.doesNotMatch(JSON.stringify(v), /secret|req-000/);
  assert.deepEqual(publicView(order(), NOW).refunds, []);
});

test("an order with any refund record is never deleted", () => {
  const o = order({ status: "cancelled", paymentStatus: "unpaid", stockDeducted: false, refunds: [{ id: "x", amount: 1, at: 1, canceledAt: 2 }] });
  assert.equal(planDelete(o, []).code, "not_deletable");
  assert.equal(canDeleteOrder(o), false);
});

test("sales are less the refunds, and a cancelled order is not taken off twice", () => {
  const paid = add(order(), {});
  const gone = add(order({ status: "cancelled", paymentStatus: "refund_needed" }), { amount: 29, reason: "cancel" });
  const s = salesSummary([paid, gone], NOW);
  assert.equal(s.todayRev, 20);
  assert.equal(s.todayRefund, 9);
  assert.equal(s.monthRefund, 9);
});

test("one refund mail per record, and it says number, amount, method, reason, date", () => {
  let o = add(order(), {});
  assert.equal(autoMailFits(o, "refund", "req-0000000000000001"), true);
  assert.equal(autoMailFits(o, "refund", "nope"), false);
  o = { ...o, autoMail: { "refund_req-0000000000000001": { state: "sent", at: NOW } } };
  assert.equal(autoMailState(o, "refund", NOW, "req-0000000000000001"), "sent");
  const two = add(o, { amount: 1, requestId: "req-0000000000000002" });
  assert.equal(autoMailState(two, "refund", NOW, "req-0000000000000002"), null);
  const ko = autoMailContent("refund", o, o.refunds[0]);
  assert.match(ko.subject, /NM-1.*환불/);
  for (const re of [/환불 금액: \$9\.00/, /방법: Zelle/, /이유: 배송비/, /날짜: 12월 22일/]) assert.match(ko.text, re);
  const en = autoMailContent("refund", { ...o, lang: "en" }, { ...o.refunds[0], reason: "other", note: "broken jar\nsorry", method: "venmo" });
  for (const re of [/Amount: \$9\.00/, /Sent by: Venmo/, /Reason: broken jar sorry/, /Date: Dec 22/]) assert.match(en.text, re);
  assert.doesNotMatch(ko.text + en.text, /TEST BUYER/);
  const cancelled = { ...o, ...planRefundCancel(o, "req-0000000000000001", NOW).patch };
  assert.equal(autoMailFits(cancelled, "refund", "req-0000000000000001"), false);
});

test("a refund mail that did not go out is listed with the other failed mails", () => {
  const o = { ...add(order(), {}), autoMail: { "refund_req-0000000000000001": { state: "failed", at: NOW } } };
  assert.deepEqual(autoMailProblems(o, NOW), [{ type: "refund", refundId: "req-0000000000000001", state: "failed" }]);
  assert.deepEqual(autoMailProblems({ ...o, ...planRefundCancel(o, "req-0000000000000001", NOW).patch }, NOW), []);
});
