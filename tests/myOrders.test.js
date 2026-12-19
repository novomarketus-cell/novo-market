import { test } from "node:test";
import assert from "node:assert/strict";
import { MY_ORDERS_KEY, MAX_MY_ORDERS, listMyOrders, addMyOrder, removeMyOrder, clearMyOrders } from "../src/myOrders.js";

const memStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, _m: m };
};
const tok = n => String(n).padStart(43, "t");

test("the key is novo_my_orders and the cap is 50", () => {
  assert.equal(MY_ORDERS_KEY, "novo_my_orders");
  assert.equal(MAX_MY_ORDERS, 50);
});

test("add dedupes and puts newest first", () => {
  const s = memStore();
  addMyOrder(s, tok(1)); addMyOrder(s, tok(2)); addMyOrder(s, tok(1));
  assert.deepEqual(listMyOrders(s), [tok(1), tok(2)]);
});

test("caps at 50", () => {
  const s = memStore();
  for (let i = 0; i < 60; i++) addMyOrder(s, tok(i));
  const l = listMyOrders(s);
  assert.equal(l.length, 50);
  assert.equal(l[0], tok(59));
  assert.equal(l[49], tok(10));
});

test("broken JSON gives an empty list", () => {
  assert.deepEqual(listMyOrders(memStore({ novo_my_orders: "{nope" })), []);
  assert.deepEqual(listMyOrders(memStore({ novo_my_orders: JSON.stringify({ a: 1 }) })), []);
  assert.deepEqual(listMyOrders(memStore({ novo_my_orders: JSON.stringify([1, null, "ok", {}]) })), ["ok"]);
  assert.deepEqual(listMyOrders(null), []);
});

test("remove", () => {
  const s = memStore();
  addMyOrder(s, tok(1)); addMyOrder(s, tok(2));
  removeMyOrder(s, tok(1));
  assert.deepEqual(listMyOrders(s), [tok(2)]);
  removeMyOrder(s, "missing");
  assert.deepEqual(listMyOrders(s), [tok(2)]);
});

test("clear", () => {
  const s = memStore();
  addMyOrder(s, tok(1));
  clearMyOrders(s);
  assert.deepEqual(listMyOrders(s), []);
  assert.equal(s._m.has("novo_my_orders"), false);
});

test("a store that throws is ignored and empty tokens are not saved", () => {
  const bad = { getItem() { throw new Error("x"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("x"); } };
  assert.deepEqual(addMyOrder(bad, tok(1)), [tok(1)]);
  assert.doesNotThrow(() => { removeMyOrder(bad, tok(1)); clearMyOrders(bad); });
  const s = memStore();
  addMyOrder(s, ""); addMyOrder(s, null);
  assert.deepEqual(listMyOrders(s), []);
});

import { fetchMyOrders } from "../src/myOrders.js";

test("fetchMyOrders asks for at most 5 at a time and keeps the order of the tokens", async () => {
  const toks = Array.from({ length: 12 }, (_, i) => tok(i));
  let running = 0, peak = 0;
  const one = async t => {
    running += 1; peak = Math.max(peak, running);
    await new Promise(r => setTimeout(r, 5));
    running -= 1;
    if (t === tok(3)) { const e = new Error("x"); e.code = "not_found"; throw e; }
    if (t === tok(4)) { const e = new Error("x"); e.code = "network"; throw e; }
    return { view: { code: t.slice(-2) } };
  };
  const seen = [];
  const out = await fetchMyOrders(toks, one, { limit: 5, onItem: r => seen.push(r.token) });
  assert.ok(peak <= 5 && peak > 1, `peak ${peak}`);
  assert.deepEqual(out.map(r => r.token), toks);
  assert.equal(out[3].state, "notfound");
  assert.equal(out[4].state, "failed");
  assert.equal(out[0].state, "ok"); assert.equal(out[0].view.code, "t0");
  assert.equal(seen.length, 12);
});

test("fetchMyOrders with nothing to fetch returns nothing", async () => {
  assert.deepEqual(await fetchMyOrders([], async () => { throw new Error("never"); }), []);
});
