import { test } from "node:test";
import assert from "node:assert/strict";
import { laDay, salesSummary, isPayLate, isShipLate, inTab, matchOrder, nextStep, addressLine, packTotals, lowItems, parseTrackingPaste, noticeText, methodOf, iPaidAtMs, fmtOrderAt, noticesOf, lastNotice, noticeAllowed, noticeLine, canArchive, canDeleteOrder, canDeleteProduct, productsWithOrders, paymentText } from "../src/admin/adminLogic.js";

const H = 3600000;
const NOW = Date.UTC(2026, 11, 21, 20, 0, 0); // Dec 21 12:00 in Los Angeles
const ord = (o = {}) => ({ orderNum: "N-1", status: "confirmed", deliveryMethod: "delivery", total: 10, customer: { name: "Test Kim" }, ...o });

test("laDay uses Los Angeles, not UTC", () => {
  assert.equal(laDay(Date.UTC(2026, 11, 22, 3, 0, 0)), "2026-12-21"); // 7pm Dec 21 in LA is already Dec 22 in UTC
  assert.equal(laDay(Date.UTC(2026, 11, 21, 9, 0, 0)), "2026-12-21");
  assert.equal(laDay(Date.UTC(2026, 6, 1, 6, 59, 0)), "2026-06-30"); // summer: UTC-7
});

test("sales: an evening order in LA counts today, unpaid and cancelled orders do not count as revenue", () => {
  const late = Date.UTC(2026, 11, 22, 4, 30, 0); // 8:30pm Dec 21 LA
  const now = Date.UTC(2026, 11, 22, 5, 0, 0);   // 9pm Dec 21 LA
  const s = salesSummary([
    ord({ createdAt: late, total: 50 }),
    ord({ createdAt: late, total: 20, status: "pending_payment" }),
    ord({ createdAt: late, total: 99, status: "cancelled" }),
    ord({ createdAt: now - 3 * 24 * H, total: 30 }),
    ord({ createdAt: now - 9 * 24 * H, total: 70 }),
  ], now);
  assert.equal(s.todayOrders, 2);
  assert.equal(s.todayRev, 50);
  assert.equal(s.weekRev, 80);
});

test("payment deadline passed: payDeadline when the order has one (an extended one too)", () => {
  const o = ord({ status: "pending_payment", createdAt: NOW - 100 * H, payDeadline: NOW - 1 });
  assert.equal(isPayLate(o, NOW), true);
  assert.equal(isPayLate({ ...o, payDeadline: NOW + 1 }, NOW), false);
  assert.equal(isPayLate({ ...o, payDeadline: NOW }, NOW), false);
  assert.equal(isPayLate({ ...o, payDeadline: NOW + 23 * H }, NOW), false); // "payment not found" gave 24 more hours
  assert.equal(isPayLate({ ...o, payDeadline: { toMillis: () => NOW - 5 } }, NOW), true);
});

test("payment deadline passed: an old order without payDeadline gets 24 hours from the order", () => {
  assert.equal(isPayLate(ord({ status: "pending_payment", createdAt: NOW - 25 * H }), NOW), true);
  assert.equal(isPayLate(ord({ status: "pending_payment", createdAt: NOW - 23 * H }), NOW), false);
  assert.equal(isPayLate(ord({ status: "pending_payment", createdAt: { seconds: (NOW - 25 * H) / 1000 } }), NOW), true);
  assert.equal(isPayLate(ord({ status: "pending_payment" }), NOW), false);
});

test("payment deadline passed: only while the order is unpaid", () => {
  for (const status of ["payment_submitted", "confirmed", "preparing", "shipped", "delivered", "cancelled"])
    assert.equal(isPayLate(ord({ status, createdAt: NOW - 99 * H, payDeadline: NOW - H }), NOW), false, status);
});

test("shipping delay after 48 hours, parcels only", () => {
  assert.equal(isShipLate(ord({ updatedAt: NOW - 49 * H }), NOW), true);
  assert.equal(isShipLate(ord({ status: "preparing", updatedAt: NOW - 47 * H }), NOW), false);
  assert.equal(isShipLate(ord({ deliveryMethod: "buena_park", updatedAt: NOW - 99 * H }), NOW), false);
  assert.equal(isShipLate(ord({ status: "shipped", updatedAt: NOW - 99 * H }), NOW), false);
});

test("tabs", () => {
  assert.equal(inTab(ord({ status: "payment_submitted" }), "submitted", NOW), true);
  assert.equal(inTab(ord(), "ship", NOW), true);
  assert.equal(inTab(ord(), "pickup", NOW), false);
  assert.equal(inTab(ord({ deliveryMethod: "irvine" }), "pickup", NOW), true);
  assert.equal(inTab(ord({ status: "cancelled" }), "done", NOW), true);
  assert.equal(methodOf(ord({ deliveryMethod: undefined })), "ship");
});

test("search finds sender, email, tracking, phone digits and instagram", () => {
  const o = ord({ senderName: "Seoyeon K", email: "sy@example.com", trackingNum: "9400 1118 9922", phone: "(949) 555-0148", igHandle: "sy.k" });
  for (const q of ["seoyeon", "SY@EXAMPLE", "9400", "9495550148", "555-0148", "sy.k", "n-1", "test kim"]) assert.equal(matchOrder(o, q), true, q);
  assert.equal(matchOrder(o, "nobody"), false);
  assert.equal(matchOrder(o, ""), true);
});

test("next step", () => {
  assert.equal(nextStep(ord({ status: "payment_submitted" })).k, "pay");
  assert.equal(nextStep(ord({ status: "confirmed" })).k, "prep");
  assert.equal(nextStep(ord({ status: "preparing" })).k, "ship");
  assert.equal(nextStep(ord({ status: "preparing", deliveryMethod: "buena_park" })).k, "pickdone");
  assert.equal(nextStep(ord({ status: "pending_payment" })), null);
});

test("address has no stray commas; pickup has no address", () => {
  assert.equal(addressLine(ord({ customer: { address: "1 A St", city: "Irvine", state: "CA", zip: "92618" } })), "1 A St, Irvine, CA 92618");
  assert.equal(addressLine(ord({ deliveryMethod: "buena_park", customer: { address: "", city: "", state: "", zip: "" } })), "부에나파크 픽업");
  assert.equal(addressLine(ord({ customer: { address: "1 A St", addr2: "Apt 2", city: "X", state: "CA", zip: "" } })), "1 A St, Apt 2, X, CA");
});

test("packing totals add flavors across orders", () => {
  const t = packTotals([
    ord({ items: [{ id: "a", name: "Rice", variant: "Beef", qty: 2 }, { id: "b", name: "Sweet", qty: 1 }] }),
    ord({ items: [{ id: "a", name: "Rice", variant: "Beef", qty: 3 }, { id: "a", name: "Rice", variant: "Chicken", qty: 1 }] }),
  ]);
  assert.deepEqual(t, [{ label: "Rice (Beef)", qty: 5 }, { label: "Sweet", qty: 1 }, { label: "Rice (Chicken)", qty: 1 }]);
});

test("low items: per flavor, ≤5 and sold out, products on sale only", () => {
  const l = lowItems([
    { id: "a", active: true, nameKo: "A", stock: 3 },
    { id: "b", active: true, nameKo: "B", stock: 6 },
    { id: "c", active: true, nameKo: "C", variants: [{ label: "x", stock: 0 }, { label: "y", stock: 9 }] },
    { id: "d", active: false, nameKo: "D", stock: 0 },
  ]);
  assert.deepEqual(l.map(x => [x.name, x.stock]), [["A", 3], ["C (x)", 0]]);
});

test("tracking paste", () => {
  const r = parseTrackingPaste('주문번호,송장번호\nN-1,9400 1118\n\n"N-2";1Z999\nbroken line\nN-3,');
  assert.deepEqual(r.rows, [{ orderNum: "N-1", trackingNum: "9400 1118" }, { orderNum: "N-2", trackingNum: "1Z999" }]);
  assert.deepEqual(r.bad, ["broken line", "N-3,"]);
});

test("notice texts name the order, never promise a date or a period", () => {
  const o = ord({ orderNum: "N-9", total: 42.5 });
  for (const lang of ["ko", "en"]) for (const [kind, reason] of [["pay"], ["ship", "soon"], ["ship", "stock"], ["ship", "off"], ["ship", "other"]]) {
    const s = noticeText(o, kind, reason, lang);
    assert.match(s, /N-9/);
    assert.doesNotMatch(s, /\d+\s*(business\s*)?days|영업일|일 안에|내일|tomorrow|by (mon|tue|wed|thu|fri)/i);
  }
  assert.match(noticeText(o, "pay", null, "en"), /\$42\.50/);
  assert.match(noticeText(o, "ship", "soon", "ko"), /Ground/);
});

test("I Paid time is the last change while the order waits for the owner", () => {
  assert.equal(iPaidAtMs(ord({ status: "payment_submitted", updatedAt: 123 })), 123);
  assert.equal(iPaidAtMs(ord({ status: "confirmed", updatedAt: 123 })), null);
});

test("fmtOrderAt: LA time, year only when not this year, empty without createdAt", () => {
  assert.equal(fmtOrderAt(Date.UTC(2026, 11, 21, 22, 22), NOW), "12/21(월) 오후 2:22");
  assert.equal(fmtOrderAt(Date.UTC(2025, 11, 21, 22, 22), NOW), "2025/12/21(일) 오후 2:22");
  assert.equal(fmtOrderAt(Date.UTC(2026, 11, 22, 3, 0), NOW), "12/21(월) 오후 7:00"); // UTC 03:00 is the evening before in LA
  assert.equal(fmtOrderAt(Date.UTC(2026, 11, 21, 8, 5), NOW), "12/21(월) 오전 12:05"); // 00:05 in LA
  assert.equal(fmtOrderAt(Date.UTC(2026, 11, 21, 20, 0), NOW), "12/21(월) 오후 12:00");
  assert.equal(fmtOrderAt(undefined, NOW), "");
  assert.equal(fmtOrderAt(null, NOW), "");
});

test("sales: month by LA calendar, week = last 7 days, unpaid and cancelled never count as revenue", () => {
  const now = Date.UTC(2026, 11, 3, 20, 0, 0); // Dec 3, 12:00 LA
  const s = salesSummary([
    ord({ createdAt: now, total: 10 }),                                  // today
    ord({ createdAt: now - 2 * 24 * H, total: 20 }),                      // Dec 1: this month and this week
    ord({ createdAt: now - 4 * 24 * H, total: 40 }),                      // Nov 29: this week, last month
    ord({ createdAt: Date.UTC(2026, 11, 1, 7, 30, 0), total: 5 }),        // Nov 30 11:30pm LA: last month, not this month
    ord({ createdAt: now - 1 * H, total: 7, status: "pending_payment" }), // counts as an order, not as revenue
    ord({ createdAt: now - 1 * H, total: 99, status: "cancelled" }),
  ], now);
  assert.equal(s.todayRev, 10);
  assert.equal(s.monthRev, 30);
  assert.equal(s.monthOrders, 3);
  assert.equal(s.weekRev, 75);
  assert.equal(s.weekOrders, 5);
});

test("archived orders are only in the archive tab", () => {
  const a = ord({ status: "delivered", archived: true });
  assert.equal(inTab(a, "arch", NOW), true);
  assert.equal(inTab(a, "done", NOW), false);
  assert.equal(inTab(ord({ status: "delivered" }), "arch", NOW), false);
  assert.equal(inTab(ord({ status: "delivered" }), "done", NOW), true);
  assert.equal(matchOrder(a, "N-1"), true); // search still finds it
});

test("notices: records per kind, newest last; the server only takes pay while unpaid and ship while cooking", () => {
  const o = ord({ notices: [{ kind: "ship", method: "copy", at: 2000 }, { kind: "pay", method: "email", at: 1000 }, { kind: "pay", method: "email", at: 3000 }, { kind: "x", method: "email", at: 1 }, { kind: "pay", method: "sms", at: 1 }] });
  assert.deepEqual(noticesOf(o, "pay").map(n => n.at), [1000, 3000]);
  assert.equal(lastNotice(o, "pay").at, 3000);
  assert.equal(lastNotice(ord(), "pay"), null);
  assert.equal(noticeAllowed(ord({ status: "pending_payment" }), "pay"), true);
  assert.equal(noticeAllowed(ord({ status: "confirmed" }), "pay"), false);
  assert.equal(noticeAllowed(ord({ status: "preparing" }), "ship"), true);
  assert.equal(noticeAllowed(ord({ status: "shipped" }), "ship"), false);
  assert.match(noticeLine({ kind: "pay", method: "copy", at: Date.UTC(2026, 11, 21, 22, 22) }, NOW), /^입금 안내 보냄 · 12\/21\(월\) 오후 2:22 · 문구 복사$/);
});

test("archive only finished orders; delete only orders cancelled before any payment", () => {
  assert.equal(canArchive(ord({ status: "delivered" })), true);
  assert.equal(canArchive(ord({ status: "cancelled" })), true);
  assert.equal(canArchive(ord({ status: "shipped" })), false);
  assert.equal(canArchive(ord({ status: "pending_payment" })), false);
  assert.equal(canArchive(ord({ status: "delivered", archived: true })), false);
  assert.equal(canDeleteOrder(ord({ status: "cancelled", paymentStatus: "unpaid" })), true);
  assert.equal(canDeleteOrder(ord({ status: "cancelled" })), false); // old order without paymentStatus: archive only (the server refuses it too)
  assert.equal(canDeleteOrder(ord({ status: "cancelled", paymentStatus: "submitted" })), false);
  assert.equal(canDeleteOrder(ord({ status: "cancelled", paymentStatus: "refund_needed" })), false);
  assert.equal(canDeleteOrder(ord({ status: "cancelled", paymentStatus: "unpaid", senderName: "Kim" })), false);
  assert.equal(canDeleteOrder(ord({ status: "delivered" })), false);
});

test("a product with any order history cannot be deleted", () => {
  const orders = [ord({ items: [{ id: "p1", qty: 1 }, { id: 7, qty: 1 }] }), ord({ items: null })];
  assert.deepEqual([...productsWithOrders(orders)].sort(), ["7", "p1"]);
  assert.equal(canDeleteProduct({ id: "p1" }, orders), false);
  assert.equal(canDeleteProduct({ id: "7" }, orders), false);
  assert.equal(canDeleteProduct({ id: "p2" }, orders), true);
});

test("the payment line reads well with or without a sender name", () => {
  assert.equal(paymentText({ paymentMethod: "zelle" }), "Zelle · 보낸 사람 이름 없음");
  assert.equal(paymentText({ paymentMethod: "venmo", senderName: "" }), "Venmo · 보낸 사람 이름 없음");
  assert.equal(paymentText({ paymentMethod: "cash" }), "Cash · 보낸 사람 이름 없음");
  assert.equal(paymentText({ paymentMethod: "zelle", senderName: "JANE KIM" }), "Zelle · 보낸 사람 JANE KIM");
  assert.equal(paymentText({ senderName: "JANE KIM" }), "보낸 사람 JANE KIM");
  assert.equal(paymentText({}), "");
});
