import { test } from "node:test";
import assert from "node:assert/strict";
import { laDay, salesSummary, isPayLate, isShipLate, inTab, matchOrder, nextStep, addressLine, packTotals, lowItems, parseTrackingPaste, noticeText, methodOf, iPaidAtMs, fmtOrderAt } from "../src/admin/adminLogic.js";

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

test("payment overdue after 72 hours, only when unpaid", () => {
  assert.equal(isPayLate(ord({ status: "pending_payment", createdAt: NOW - 73 * H }), NOW), true);
  assert.equal(isPayLate(ord({ status: "pending_payment", createdAt: NOW - 71 * H }), NOW), false);
  assert.equal(isPayLate(ord({ status: "payment_submitted", createdAt: NOW - 99 * H }), NOW), false);
  assert.equal(isPayLate(ord({ status: "pending_payment" }), NOW), false);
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
