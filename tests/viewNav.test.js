import { test } from "node:test";
import assert from "node:assert/strict";
import { productPath, productIdFromPath, orderPath, orderTokenFromPath, viewKey, viewUrl, viewFromEntry, planHistory } from "../src/viewNav.js";

const V = (page, step = 0, sel = null) => ({ page, step, sel });
const entryOf = (v, prev = null) => ({ key: viewKey(v), ...V(v.page, v.step, v.sel), prev });

test("product addresses round-trip and reject other paths", () => {
  assert.equal(productPath("abc123"), "/p/abc123");
  assert.equal(productIdFromPath("/p/abc123"), "abc123");
  assert.equal(productIdFromPath("/p/abc123/"), "abc123");
  assert.equal(productIdFromPath(productPath("a b/c")), "a b/c");
  for (const bad of ["/", "/admin", "/p", "/p/", "/p/a/b", "/x/p/a", "/p/%E0%A4%A", "", null, undefined, `/p/${"x".repeat(201)}`]) assert.equal(productIdFromPath(bad), null, String(bad));
});

test("viewKey and viewUrl ignore step outside the cart page and keep the product", () => {
  assert.equal(viewKey(V("shop", 2)), "shop|0|");
  assert.equal(viewKey(V("cart", 1)), "cart|1|");
  assert.equal(viewKey(V("home", 0, "p1")), "home|0|p1");
  assert.equal(viewKey({ page: "bogus" }), "home|0|");
  assert.equal(viewUrl(V("home", 0, "p1")), "/p/p1");
  assert.equal(viewUrl(V("cart", 1)), "/");
});

test("viewFromEntry only accepts our own entries", () => {
  assert.deepEqual(viewFromEntry(entryOf(V("cart", 1))), V("cart", 1));
  assert.equal(viewFromEntry(null), null);
  assert.equal(viewFromEntry({ page: "shop" }), null);
  assert.equal(viewFromEntry({ key: "x", page: "nope" }), null);
});

test("planHistory: first view replaces, same view does nothing", () => {
  assert.equal(planHistory(null, V("home")).action, "replace");
  assert.equal(planHistory(entryOf(V("home")), V("home")).action, "none");
});

test("planHistory: forward moves push with the view they came from", () => {
  const p = planHistory(entryOf(V("shop")), V("home", 0, "p1"));
  assert.equal(p.action, "push");
  assert.equal(p.url, "/p/p1");
  assert.equal(p.entry.prev, "shop|0|");
  assert.equal(planHistory(entryOf(V("cart", 0), "shop|0|"), V("cart", 1)).action, "push");
});

test("planHistory: going to the screen you came from goes back instead of stacking", () => {
  assert.equal(planHistory(entryOf(V("cart", 1), "cart|0|"), V("cart", 0)).action, "back"); // checkout's back arrow
  assert.equal(planHistory(entryOf(V("home", 0, "p1"), "shop|0|"), V("shop")).action, "back"); // closing a product
});

test("planHistory: payment and done replace the checkout entry so back never returns to a sent order", () => {
  const cur = entryOf(V("cart", 1), "cart|0|");
  const p = planHistory(cur, V("cart", 2));
  assert.equal(p.action, "replace");
  assert.equal(p.entry.prev, "cart|0|");
  assert.equal(planHistory(entryOf(V("cart", 2), "cart|0|"), V("cart", 3)).action, "replace");
});

test("planHistory: closing a product opened by link replaces, and forceReplace always replaces", () => {
  const landed = entryOf(V("home", 0, "p1"), null);
  const p = planHistory(landed, V("home"));
  assert.equal(p.action, "replace");
  assert.equal(p.url, "/");
  assert.equal(p.entry.prev, null);
  assert.equal(planHistory(entryOf(V("shop")), V("home"), { forceReplace: true }).action, "replace");
});

const TOK = "A".repeat(43);

test("order addresses round-trip and reject anything that is not a 43-character token", () => {
  assert.equal(orderPath(TOK), `/o/${TOK}`);
  assert.equal(orderTokenFromPath(`/o/${TOK}`), TOK);
  assert.equal(orderTokenFromPath(`/o/${TOK}/`), TOK);
  const mixed = "a-_Z0".repeat(8) + "abc"; // 43 characters from the token alphabet
  assert.equal(orderTokenFromPath(orderPath(mixed)), mixed);
  for (const bad of ["/", "/o", "/o/", "/o/short", `/o/${"A".repeat(42)}`, `/o/${"A".repeat(44)}`, `/o/${"A".repeat(42)}!`, `/x/o/${TOK}`, `/p/${TOK}`, "", null, undefined]) assert.equal(orderTokenFromPath(bad), null, String(bad));
});

test("the order page keeps its token in sel and has its own address; the orders list is /orders", () => {
  assert.equal(viewKey(V("order", 3, TOK)), `order|0|${TOK}`);
  assert.equal(viewUrl(V("order", 0, TOK)), `/o/${TOK}`);
  assert.equal(viewUrl(V("order", 0, null)), "/orders"); // no token: nothing to show, the list is the safe place
  assert.equal(viewUrl(V("history")), "/orders");
  assert.equal(viewUrl(V("history", 0, "p1")), "/orders");
  assert.equal(viewUrl(V("cart")), "/");
  assert.deepEqual(viewFromEntry(entryOf(V("order", 0, TOK))), V("order", 0, TOK));
});

test("planHistory: showing a placed order swaps the checkout entry, and leaving it goes back to where we were", () => {
  const checkout = entryOf(V("cart", 1), "cart|0|");
  const p = planHistory(checkout, V("order", 0, TOK));
  assert.equal(p.action, "replace");
  assert.equal(p.url, `/o/${TOK}`);
  assert.equal(p.entry.prev, "cart|0|");
  const onOrder = entryOf(V("order", 0, TOK), "cart|0|");
  assert.equal(planHistory(onOrder, V("cart", 0)).action, "back");
  assert.equal(planHistory(onOrder, V("shop")).action, "push");
});

test("planHistory: an order opened from the orders list is a new entry, so Back returns to the list", () => {
  const list = entryOf(V("history"), null);
  const p = planHistory(list, V("order", 0, TOK));
  assert.equal(p.action, "push");
  assert.equal(p.url, `/o/${TOK}`);
  const onOrder = entryOf(V("order", 0, TOK), "history|0|");
  assert.deepEqual(planHistory(onOrder, V("history")), { action: "back" });
});
