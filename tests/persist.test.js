import { test } from "node:test";
import assert from "node:assert/strict";
import { packCart, unpackCart, restoreCart, packInfo, unpackInfo, readLang, getStore, loadJSON, saveJSON, dropKey, CART_MAX_AGE } from "../src/persist.js";
import { cartLineOf } from "../src/cart.js";

const NOW = 1_800_000_000_000;
const noodle = { id: "pN", nameKo: "국수", price: 6, minQty: 2, mixMatch: true, stock: 0, variants: [{ label: "일반맛", price: 6, stock: 5 }, { label: "시금치맛", price: 6, stock: 1 }, { label: "품절맛", price: 6, stock: 0 }] };
const rice = { id: "pR", nameKo: "쌀", price: 10, stock: 4 };
const products = [noodle, rice, { id: "pH", price: 3, stock: 9, active: false }, { id: "pZ", price: 0, stock: 9 }];
const make = (p, v, q) => cartLineOf(p, v, q);
const st = (pid, variant, qty) => ({ pid, variant, qty });

test("packCart stores only id, option and quantity, never names or prices", () => {
  const cart = [cartLineOf(rice, null, 2), cartLineOf(noodle, noodle.variants[0], 3)];
  const packed = packCart(cart, NOW);
  assert.deepEqual(packed, { v: 1, savedAt: NOW, lines: [{ pid: "pR", variant: null, qty: 2 }, { pid: "pN", variant: "일반맛", qty: 3 }] });
  const text = JSON.stringify(packed);
  assert.ok(!text.includes("국수") && !text.includes("price") && !text.includes("nameKo"));
});

test("packCart gives null for an empty cart", () => {
  assert.equal(packCart([], NOW), null);
  assert.equal(packCart(null, NOW), null);
});

test("unpackCart round-trips and rejects other versions, junk and old carts", () => {
  const packed = packCart([cartLineOf(rice, null, 2)], NOW);
  assert.deepEqual(unpackCart(packed, NOW + 1000), [st("pR", null, 2)]);
  assert.deepEqual(unpackCart({ ...packed, v: 2 }, NOW), []);
  assert.deepEqual(unpackCart(null, NOW), []);
  assert.deepEqual(unpackCart("junk", NOW), []);
  assert.deepEqual(unpackCart({ v: 1, savedAt: NOW, lines: "x" }, NOW), []);
  assert.deepEqual(unpackCart(packed, NOW + CART_MAX_AGE + 1), []);
  assert.deepEqual(unpackCart({ ...packed, savedAt: NOW + 10 * 24 * 3600 * 1000 }, NOW), []);
});

test("unpackCart drops bad lines and duplicates but keeps good ones", () => {
  const raw = { v: 1, savedAt: NOW, lines: [{ pid: "pR", variant: null, qty: 2 }, { pid: "pR", variant: null, qty: 5 }, { pid: "", qty: 1 }, { pid: "pX", qty: 0 }, { pid: "pX", qty: 1.5 }, { pid: "pX", qty: 100000 }, { pid: 7, qty: 1 }, { pid: "pN", variant: 5, qty: 1 }, null, { pid: "pN", variant: "일반맛", qty: 1 }] };
  assert.deepEqual(unpackCart(raw, NOW), [st("pR", null, 2), st("pN", "일반맛", 1)]);
});

test("restoreCart rebuilds lines from live products with the current price", () => {
  const { lines, notices } = restoreCart([st("pR", null, 2), st("pN", "일반맛", 2)], products, make);
  assert.equal(notices.length, 0);
  assert.deepEqual(lines.map(l => [l.id, l.qty, l.price]), [["pR", 2, 10], ["pN__일반맛", 2, 6]]);
});

test("restoreCart drops removed and hidden products", () => {
  const { lines, notices } = restoreCart([st("pGone", null, 1), st("pH", null, 1)], products, make);
  assert.equal(lines.length, 0);
  assert.deepEqual(notices.map(n => n.kind), ["gone", "gone"]);
});

test("restoreCart drops a deleted option and a product whose options changed", () => {
  const { lines, notices } = restoreCart([st("pN", "딸기맛", 1), st("pN", null, 1), st("pR", "작은 것", 1)], products, make);
  assert.equal(lines.length, 0);
  assert.deepEqual(notices.map(n => n.kind), ["optionGone", "optionGone", "optionGone"]);
});

test("restoreCart drops sold-out items and lowers quantity to the stock left", () => {
  const { lines, notices } = restoreCart([st("pN", "품절맛", 1), st("pN", "시금치맛", 3), st("pR", null, 9)], products, make);
  assert.deepEqual(lines.map(l => [l.id, l.qty]), [["pN__시금치맛", 1], ["pR", 4]]);
  assert.deepEqual(notices.map(n => [n.kind, n.qty]), [["soldOut", undefined], ["reduced", 1], ["reduced", 4], ["min", undefined]]); // the 1 flavor kept is below the noodle's minimum of 2
});

test("restoreCart refuses an item that has no price now", () => {
  const { lines, notices } = restoreCart([st("pZ", null, 1)], products, make);
  assert.equal(lines.length, 0);
  assert.equal(notices[0].kind, "noPrice");
});

test("restoreCart refuses an option the page treats as not available yet (other options have prices)", () => {
  const partial = { id: "pP", price: 0, stock: 0, variants: [{ label: "A", price: 5, stock: 3 }, { label: "B", price: 0, stock: 3 }] };
  const { lines, notices } = restoreCart([st("pP", "B", 1), st("pP", "A", 1)], [partial], make);
  assert.deepEqual(lines.map(l => l.id), ["pP__A"]);
  assert.deepEqual(notices.map(n => n.kind), ["noPrice"]);
});

test("restoreCart keeps a line below the minimum quantity and says so once per product", () => {
  const { lines, notices } = restoreCart([st("pN", "일반맛", 1)], products, make);
  assert.equal(lines.length, 1);
  assert.deepEqual(notices.map(n => [n.kind, n.min]), [["min", 2]]);
  const two = restoreCart([st("pN", "일반맛", 1), st("pN", "시금치맛", 1)], products, make);
  assert.equal(two.notices.length, 0);
});

test("restoreCart on no products restores nothing without crashing", () => {
  const { lines, notices } = restoreCart([st("pR", null, 1)], [], make);
  assert.equal(lines.length, 0);
  assert.equal(notices.length, 1);
});

test("packInfo stores only when the customer opted in, and never the gate code or a payment id", () => {
  const info = { name: "JANE KIM", phone: "(714) 555-0100", email: "jane@example.com", ig: "jane.kim", addr: "1 MAIN ST", city: "IRVINE", state: "CA", zip: "92618", gateCode: "#1234", payId: "@jane" };
  assert.equal(packInfo(info, false), null);
  const packed = packInfo(info, true);
  assert.deepEqual(packed.info, { name: "JANE KIM", phone: "(714) 555-0100", email: "jane@example.com", addr: "1 MAIN ST", addr2: "", city: "IRVINE", state: "CA", zip: "92618", ig: "jane.kim" });
  const text = JSON.stringify(packed);
  assert.ok(!text.includes("#1234") && !text.includes("@jane") && !text.includes("gateCode") && !text.includes("payId"));
  assert.ok(packed.info.email === "jane@example.com"); // the email is kept under the same "remember" consent as the phone and address
  assert.ok(!JSON.stringify(packInfo(info, false)) || packInfo(info, false) === null); // not ticked: nothing, email included
});

test("unpackInfo accepts only a valid opted-in record and ignores extra fields", () => {
  const packed = packInfo({ name: "A", phone: "1", addr: "", city: "", state: "", zip: "" }, true);
  assert.deepEqual(unpackInfo(packed), { info: { name: "A", phone: "1", email: "", addr: "", addr2: "", city: "", state: "", zip: "", ig: "" } });
  assert.equal(unpackInfo({ ...packed, remember: false }), null);
  assert.equal(unpackInfo({ ...packed, v: 2 }), null);
  assert.equal(unpackInfo(null), null);
  const withExtra = { v: 1, remember: true, info: { name: "A", gateCode: "#1", phone: 5 } };
  assert.deepEqual(unpackInfo(withExtra), { info: { name: "A", phone: "", email: "", addr: "", addr2: "", city: "", state: "", zip: "", ig: "" } });
});

test("readLang accepts ko and en only", () => {
  assert.equal(readLang("ko"), "ko");
  assert.equal(readLang("en"), "en");
  assert.equal(readLang("fr"), null);
  assert.equal(readLang(null), null);
});

test("storage helpers survive blocked or full storage", () => {
  const blocked = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } };
  assert.equal(loadJSON(blocked, "k"), null);
  assert.equal(saveJSON(blocked, "k", { a: 1 }), false);
  assert.doesNotThrow(() => dropKey(blocked, "k"));
  assert.equal(loadJSON(null, "k"), null);
  assert.equal(saveJSON(null, "k", 1), false);
  const mem = new Map();
  const ok = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  assert.equal(saveJSON(ok, "k", { a: 1 }), true);
  assert.deepEqual(loadJSON(ok, "k"), { a: 1 });
  mem.set("bad", "{not json");
  assert.equal(loadJSON(ok, "bad"), null);
  dropKey(ok, "k");
  assert.equal(loadJSON(ok, "k"), null);
});

test("getStore gives null when there is no localStorage (as in node)", () => {
  assert.equal(getStore(), null);
});

test("the apt / suite / unit line is remembered with the address, under the same consent", () => {
  const info = { name: "A", phone: "1", addr: "1 MAIN ST", addr2: "APT 204", city: "IRVINE", state: "CA", zip: "92618" };
  assert.equal(packInfo(info, false), null);
  assert.equal(packInfo(info, true).info.addr2, "APT 204");
  assert.equal(unpackInfo(packInfo(info, true)).info.addr2, "APT 204");
  assert.equal(unpackInfo(packInfo({ ...info, addr2: undefined }, true)).info.addr2, ""); // an older save has no addr2: empty
});

test("restoreCart says once when a pack-size product is not a multiple of its pack size", () => {
  const box = { id: "pK", nameKo: "덮밥", price: 4.5, stock: 0, minQty: 5, packStep: 5, mixMatch: true, variants: [{ label: "A", price: 4.5, stock: 20 }, { label: "B", price: 4.5, stock: 20 }] };
  const bad = restoreCart([st("pK", "A", 4), st("pK", "B", 3)], [box], make);
  assert.equal(bad.lines.length, 2);
  assert.deepEqual(bad.notices.map(n => [n.kind, n.step, n.qty]), [["pack", 5, 7]]);
  const ok = restoreCart([st("pK", "A", 4), st("pK", "B", 1)], [box], make);
  assert.equal(ok.notices.length, 0);
});
