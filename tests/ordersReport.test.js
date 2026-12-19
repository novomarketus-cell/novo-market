// Pure checks for scripts/orders-report.mjs (synthetic data only, no Firebase).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { summarizeOrders } from "../scripts/orders-report.mjs";

const NOW = new Date("2026-12-19T12:00:00Z");
// Order lines carry the product id in `id` (cart lines use `productId`); the report must read the order shape.
const line = (id, qty, variant) => (variant ? { id, qty, variant } : { id, qty });
const order = (status, stockDeducted, items = [line("p1", 1)], extra = {}) => {
  const o = { status, items, createdAt: { seconds: 1766000000 }, ...extra };
  if (stockDeducted !== "missing") o.stockDeducted = stockDeducted;
  return o;
};

test("counts stockDeducted true, false and missing per active status", () => {
  const s = summarizeOrders([
    order("pending_payment", false), order("pending_payment", false), order("pending_payment", "missing"),
    order("payment_submitted", true), order("payment_submitted", true), order("payment_submitted", false),
    order("confirmed", true), order("preparing", "missing"),
  ], NOW);
  assert.equal(s.schemaVersion, 1);
  assert.equal(s.total, 8);
  assert.deepEqual(s.activeByStatus.pending_payment, { true: 0, false: 2, missing: 1 });
  assert.deepEqual(s.activeByStatus.payment_submitted, { true: 2, false: 1, missing: 0 });
  assert.deepEqual(s.activeByStatus.confirmed, { true: 1, false: 0, missing: 0 });
  assert.deepEqual(s.activeByStatus.preparing, { true: 0, false: 0, missing: 1 });
  assert.deepEqual(s.active, { true: 3, false: 3, missing: 2 });
  assert.equal(s.byStatus.pending_payment, 3);
});

test("shipped, delivered and cancelled orders are not in the active counts", () => {
  const s = summarizeOrders([
    order("shipped", true), order("delivered", true), order("cancelled", false), order("weird", true), order("confirmed", true),
  ], NOW);
  assert.deepEqual(s.active, { true: 1, false: 0, missing: 0 });
  assert.equal(s.activeByStatus.shipped, undefined);
  assert.equal(s.activeByStatus.delivered, undefined);
  assert.equal(s.activeByStatus.cancelled, undefined);
  assert.equal(s.byStatus.shipped, 1);
  assert.equal(s.byStatus.delivered, 1);
  assert.equal(s.byStatus.cancelled, 1);
  assert.equal(s.byStatus.other, 1);
});

test("cancelled orders that still hold stock are counted", () => {
  const s = summarizeOrders([order("cancelled", true), order("cancelled", true), order("cancelled", false), order("cancelled", "missing"), order("confirmed", true)], NOW);
  assert.equal(s.inactiveStockTrue, 2);
});

test("held quantities add up per product and per flavor across orders", () => {
  const s = summarizeOrders([
    order("confirmed", true, [line("p1", 2, "Beef"), line("p1", 1, "Chicken"), line("p2", 3)]),
    order("payment_submitted", true, [line("p1", 4, "Beef"), line("p2", 1)]),
    order("pending_payment", false, [line("p1", 99, "Beef")]),
    order("cancelled", true, [line("p1", 50, "Beef")]),
    order("shipped", true, [line("p2", 70)]),
  ], NOW);
  const key = h => `${h.productId}|${h.variant}`;
  const got = Object.fromEntries(s.held.map(h => [key(h), h.qty]));
  assert.deepEqual(got, { "p1|Beef": 6, "p1|Chicken": 1, "p2|null": 4 });
  assert.equal(s.held.length, 3);
});

test("shape issues are counted by kind and an order with several problems counts once per kind", () => {
  const s = summarizeOrders([
    { createdAt: 1 },                                                    // no items, no status
    { status: "confirmed", items: [], createdAt: 1 },                    // empty items
    { status: "confirmed", items: "x", createdAt: 1 },                   // items not an array
    { status: "confirmed", items: [line("p1", "2"), line("p1", "x")], createdAt: 1 }, // two bad qty lines, one order
    { status: "confirmed", items: [line("p1", 1)] },                     // no createdAt
    order("confirmed", true),
  ], NOW);
  assert.equal(s.shapeIssues.noItems, 3);
  assert.equal(s.shapeIssues.noStatus, 1);
  assert.equal(s.shapeIssues.noCreatedAt, 1);
  assert.equal(s.shapeIssues.badQty, 1);
  assert.equal(s.total, 6);
});

test("the summary contains no name, phone, email, address, zip, token or order id", () => {
  const secrets = ["Kim Example", "555-0100-77", "kim@example.test", "123 Secret Lane", "92618-ZIP", "tok_SECRET_abc", "doc_id_XYZ123"];
  const o = order("confirmed", true, [line("p1", 2, "Beef")], {
    id: "doc_id_XYZ123", token: "tok_SECRET_abc", phone: "555-0100-77", email: "kim@example.test",
    customer: { name: "Kim Example", address: "123 Secret Lane", zip: "92618-ZIP", phone: "555-0100-77", email: "kim@example.test" },
  });
  const json = JSON.stringify(summarizeOrders([o, { ...o, status: "cancelled" }], NOW));
  for (const v of secrets) assert.ok(!json.includes(v), `leaked: ${v}`);
});

test("the script source has no write calls", () => {
  const src = readFileSync(new URL("../scripts/orders-report.mjs", import.meta.url), "utf8");
  for (const re of [/\.(set|update|delete|add|create)\s*\(/, /\bbatch\s*\(/, /runTransaction/, /writeBatch/, /\bbulkWriter\b/])
    assert.ok(!re.test(src), `write call found: ${re}`);
});
