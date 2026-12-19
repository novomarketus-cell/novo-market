import { test } from "node:test";
import assert from "node:assert/strict";
import { planStock } from "../server/stock.js";

const products = {
  noodle: { variants: [{ label: "A", price: 9, stock: 5 }, { label: "B", price: 9, stock: 5 }] },
  puff: { stock: 10, variants: [] },
};
const A = q => ({ id: "noodle", variant: "A", qty: q });
const B = q => ({ id: "noodle", variant: "B", qty: q });
const P = q => ({ id: "puff", qty: q });

test("two flavors of one product change in one write", () => {
  const r = planStock(products, [A(2), B(1)]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.writes.noodle, { variants: [{ label: "A", price: 9, stock: 3 }, { label: "B", price: 9, stock: 4 }] });
  assert.equal(r.writes.puff, undefined);
  assert.deepEqual(r.deltas, [{ id: "noodle", variant: "A", delta: -2 }, { id: "noodle", variant: "B", delta: -1 }]);
  assert.equal(products.noodle.variants[0].stock, 5, "input is not changed");
});

test("product-level stock", () => {
  const r = planStock(products, [P(3)]);
  assert.deepEqual(r.writes, { puff: { stock: 7 } });
  assert.deepEqual(r.deltas, [{ id: "puff", variant: null, delta: -3 }]);
});

test("not enough stock", () => {
  assert.deepEqual(planStock(products, [A(6), P(1)]), { ok: false, issues: [{ id: "noodle", variant: "A", name: undefined, available: 5, wanted: 6 }] });
});

test("taking a product that is gone", () => {
  const r = planStock(products, [{ id: "gone", qty: 1, name: "X" }]);
  assert.deepEqual(r, { ok: false, issues: [{ id: "gone", variant: null, name: "X", available: 0, wanted: 1 }] });
});

test("taking a flavor that is gone", () => {
  const r = planStock(products, [{ id: "noodle", variant: "Z", qty: 1 }]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.issues[0], { id: "noodle", variant: "Z", name: undefined, available: 0, wanted: 1 });
});

test("an edit takes the new items and gives back the old", () => {
  assert.equal(planStock(products, [A(3)], [A(2)]).writes.noodle.variants[0].stock, 4);
  const back = planStock(products, [A(1)], [A(2)]);
  assert.equal(back.writes.noodle.variants[0].stock, 6);
  assert.deepEqual(back.deltas, [{ id: "noodle", variant: "A", delta: 1 }]);
});

test("giving back skips what no longer exists", () => {
  const r = planStock(products, [], [{ id: "gone", qty: 2 }, { id: "noodle", variant: "Z", qty: 1 }, P(2)]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.writes, { puff: { stock: 12 } });
  assert.deepEqual(r.deltas, [{ id: "puff", variant: null, delta: 2 }]);
});

test("net zero writes nothing", () => {
  assert.deepEqual(planStock(products, [P(2)], [P(2)]), { ok: true, writes: {}, deltas: [] });
});

test("the same flavor on two lines is summed", () => {
  assert.deepEqual(planStock(products, [A(3), A(3)]).ok, false);
  assert.equal(planStock(products, [A(2), A(3)]).writes.noodle.variants[0].stock, 0);
});

// ---------- bad quantities ----------

test("taking a negative, zero, fractional, text or missing quantity is refused and writes nothing", () => {
  for (const qty of [-5, 0, 0.5, "x", "3", NaN, Infinity, null, undefined]) {
    const r = planStock(products, [{ id: "puff", qty }]);
    assert.deepEqual(r, { ok: false, issues: [{ id: "puff", variant: null, reason: "bad_qty", wanted: qty }] }, String(qty));
  }
  assert.equal(products.puff.stock, 10);
});

test("a line that is not an object is refused", () => {
  for (const it of [null, undefined, 3, "puff"]) {
    const r = planStock(products, [it]);
    assert.equal(r.ok, false);
    assert.equal(r.issues[0].reason, "bad_qty");
  }
  assert.equal(planStock(products, [P(1), null]).ok, false);
});

test("a bad line next to good ones still refuses the whole take", () => {
  const r = planStock(products, [A(1), { id: "noodle", variant: "B", qty: -1 }]);
  assert.equal(r.ok, false); assert.equal(r.writes, undefined);
  assert.deepEqual(r.issues, [{ id: "noodle", variant: "B", reason: "bad_qty", wanted: -1 }]);
});

test("giving back skips lines with a bad quantity", () => {
  const r = planStock(products, [], [P(-5), P(0.5), { id: "puff", qty: "x" }, null, P(2)]);
  assert.deepEqual(r, { ok: true, writes: { puff: { stock: 12 } }, deltas: [{ id: "puff", variant: null, delta: 2 }] });
  assert.deepEqual(planStock(products, [], [P(-5), null]), { ok: true, writes: {}, deltas: [] });
});

test("a plain out-of-stock issue has no reason", () => {
  assert.equal("reason" in planStock(products, [P(11)]).issues[0], false);
});
