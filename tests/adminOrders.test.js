import { test } from "node:test";
import assert from "node:assert/strict";
import { errKo, skipReasonKo, holdsStock, isUnpaidHold, isOverdue, needsCleanup, cleanupKind, heldByOrders, ageText, toMs, stillOverdue, stillCancellable } from "../src/adminOrders.js";

const NOW = 1_800_000_000_000;

test("server codes become Korean, unknown codes still say something", () => {
  assert.match(errKo({ code: "needs_review" }), /정리 필요/);
  assert.match(errKo({ code: "network" }), /인터넷/);
  assert.match(errKo({ code: "weird_new_code" }), /weird_new_code/);
  assert.ok(errKo(null).length > 0);
});

test("out_of_stock names the short product and numbers", () => {
  const s = errKo({ code: "out_of_stock", detail: { issues: [{ id: "p1", name: "Rice", variant: "A", available: 1, wanted: 3 }] } });
  assert.match(s, /Rice \(A\)/);
  assert.match(s, /남은 1개 \/ 필요 3개/);
});

test("tracking skip reasons are in Korean", () => {
  for (const r of ["not_found", "ambiguous", "duplicate_row", "tracking_too_long", "bad_transition"]) assert.match(skipReasonKo(r), /[가-힣]/);
});

test("only active orders with stockDeducted true hold stock", () => {
  assert.equal(holdsStock({ status: "pending_payment", stockDeducted: true }), true);
  assert.equal(holdsStock({ status: "preparing", stockDeducted: true }), true);
  assert.equal(holdsStock({ status: "shipped", stockDeducted: true }), false);
  assert.equal(holdsStock({ status: "cancelled", stockDeducted: true }), false);
  assert.equal(holdsStock({ status: "confirmed" }), false);
  assert.equal(holdsStock({ status: "confirmed", stockDeducted: false }), false);
});

test("overdue means unpaid, holding stock and past the deadline", () => {
  const o = { status: "pending_payment", stockDeducted: true, payDeadline: NOW - 1 };
  assert.equal(isOverdue(o, NOW), true);
  assert.equal(isOverdue({ ...o, payDeadline: NOW + 1 }, NOW), false);
  assert.equal(isOverdue({ ...o, stockDeducted: false }, NOW), false);
  assert.equal(isOverdue({ ...o, stockDeducted: undefined }, NOW), false);
  assert.equal(isOverdue({ ...o, status: "payment_submitted" }, NOW), false);
  assert.equal(isOverdue({ ...o, payDeadline: undefined }, NOW), false);
  // late for the screens (createdAt + 24h) but not something the panel may cancel
  assert.equal(isOverdue({ ...o, payDeadline: undefined, createdAt: NOW - 48 * 3600000 }, NOW), false);
  assert.equal(isOverdue({ ...o, payDeadline: { toMillis: () => NOW - 5 } }, NOW), true);
});

test("cleanup list: active orders not known to hold stock", () => {
  assert.equal(needsCleanup({ status: "pending_payment" }), true);
  assert.equal(needsCleanup({ status: "confirmed", stockDeducted: false }), true);
  assert.equal(needsCleanup({ status: "confirmed", stockDeducted: true }), false);
  assert.equal(needsCleanup({ status: "cancelled" }), false);
  assert.equal(needsCleanup({ status: "delivered" }), false);
  assert.equal(cleanupKind({ status: "confirmed" }), "unknown");
  assert.equal(cleanupKind({ status: "confirmed", stockDeducted: false }), "no");
});

test("held units add up per product and flavor, ignoring other orders and bad lines", () => {
  const orders = [
    { status: "pending_payment", stockDeducted: true, items: [{ id: "p1", qty: 2 }, { id: "p2", qty: 1, variant: "A" }] },
    { status: "preparing", stockDeducted: true, items: [{ id: "p2", qty: 3, variant: "A" }, { id: "p2", qty: 1, variant: "B" }, { id: "x", qty: "z" }, null] },
    { status: "cancelled", stockDeducted: true, items: [{ id: "p1", qty: 9 }] },
    { status: "confirmed", items: [{ id: "p1", qty: 9 }] },
  ];
  assert.deepEqual(heldByOrders(orders), { p1: { total: 2, flavors: {} }, p2: { total: 5, flavors: { A: 4, B: 1 } } });
  assert.deepEqual(heldByOrders(undefined), {});
});

test("age in minutes, hours, days", () => {
  assert.equal(ageText(NOW - 5 * 60000, NOW), "5분");
  assert.equal(ageText(NOW - 3 * 3600000 - 1000, NOW), "3시간");
  assert.equal(ageText(NOW - 72 * 3600000, NOW), "3일");
  assert.equal(ageText(null, NOW), "");
});

test("toMs reads numbers, dates, Firestore timestamps and nothing else", () => {
  assert.equal(toMs(5), 5);
  assert.equal(toMs({ seconds: 2 }), 2000);
  assert.equal(toMs("nope"), null);
  assert.equal(toMs(undefined), null);
});

test("the order card's hold notice shows only while the money has not been received", () => {
  assert.equal(isUnpaidHold({ status: "pending_payment", stockDeducted: true }), true);
  assert.equal(isUnpaidHold({ status: "payment_submitted", stockDeducted: true }), true);
  for (const status of ["confirmed", "preparing", "shipped", "delivered", "cancelled"]) assert.equal(isUnpaidHold({ status, stockDeducted: true }), false, status);
  assert.equal(isUnpaidHold({ status: "pending_payment", stockDeducted: false }), false);
  assert.equal(isUnpaidHold({ status: "pending_payment" }), false);
});

// The data can change while the confirm sheet is open: these look at the latest copy when "yes" is pressed.
test("bulk cancel: an order stays a target only while its latest copy is still overdue", () => {
  const o = { _docId: "a", status: "pending_payment", stockDeducted: true, payDeadline: NOW - 1 };
  assert.equal(stillOverdue([o], o, NOW), true);
  for (const change of [{ status: "payment_submitted" }, { status: "confirmed" }, { status: "cancelled", stockDeducted: false }, { payDeadline: NOW + 1000 }, { stockDeducted: false }])
    assert.equal(stillOverdue([{ ...o, ...change }], o, NOW), false, JSON.stringify(change));
  assert.equal(stillOverdue([], o, NOW), false); // deleted meanwhile
});

test("single cancel: stopped when money was announced after the sheet was opened", () => {
  const asked = { _docId: "a", status: "pending_payment" };
  assert.equal(stillCancellable([asked], asked), true);
  for (const status of ["payment_submitted", "confirmed", "preparing", "shipped", "cancelled"])
    assert.equal(stillCancellable([{ ...asked, status }], asked), false, status);
  assert.equal(stillCancellable([], asked), false);
});

test("single cancel: an order the owner already saw as paid can still be cancelled", () => {
  for (const status of ["payment_submitted", "confirmed", "preparing"]) {
    const asked = { _docId: "a", status };
    assert.equal(stillCancellable([asked], asked), true, status);
  }
  const asked = { _docId: "a", status: "payment_submitted" };
  assert.equal(stillCancellable([{ ...asked, status: "confirmed" }], asked), true);
});
