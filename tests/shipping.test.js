import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FREE_SHIP, SHIP_DEFAULT, getShipCost, shippingFor } from "../src/shipping.js";

// ZIPs at the edges of each 3-digit band, with the rate the customer page gives today.
const TABLE = [
  ["", 13], ["9", 13], ["92", 13], ["abc", 13], ["9a1", 13],
  ["00999", 13], ["01000", 13], ["02799", 13], ["02800", 13], ["05999", 13], ["06000", 13], ["06999", 13],
  ["07000", 13], ["08999", 13], ["09000", 13], ["09999", 13],
  ["10000", 13], ["14999", 13], ["15000", 13], ["19699", 13], ["19700", 13], ["20599", 13],
  ["20600", 13], ["21999", 13], ["22000", 13], ["24699", 13], ["24700", 13], ["26999", 13],
  ["27000", 13], ["39999", 13], ["40000", 13], ["42999", 13],
  ["43000", 12], ["65899", 12], ["65900", 13], ["73299", 13],
  ["73300", 11], ["73999", 11], ["74000", 13], ["74999", 13], ["75000", 11], ["79999", 11],
  ["80000", 11], ["89999", 11],
  ["90000", 9], ["92618", 9], ["961", 9], ["96199", 9], ["96200", 13], ["96699", 13],
  ["96700", 18], ["96899", 18], ["96900", 13], ["96999", 13],
  ["97000", 10], ["99499", 10], ["99500", 18], ["99999", 18],
];

test("getShipCost gives the customer page's rate at every band edge", () => {
  for (const [zip, rate] of TABLE) assert.equal(getShipCost(zip), rate, `zip ${JSON.stringify(zip)}`);
  assert.equal(getShipCost(undefined), SHIP_DEFAULT);
  assert.equal(FREE_SHIP, 150);
  assert.equal(SHIP_DEFAULT, 13);
});

// While the customer page still has its own copy (removed in a later batch), run it and compare every prefix.
test("the copy gives the same rate as the customer page's own getShipCost", t => {
  const src = readFileSync(new URL("../src/novo-market-v2.jsx", import.meta.url), "utf8");
  const start = src.indexOf("const getShipCost = (zip) => {");
  if (start < 0) { t.skip("the customer page no longer has its own getShipCost"); return; }
  const end = src.indexOf("\n};", start);
  const body = src.slice(start + "const getShipCost = ".length, end + 2);
  const original = new Function("SHIP_DEFAULT", `return (${body});`)(13);
  const zips = TABLE.map(r => r[0]);
  for (let n = 0; n < 1000; n++) zips.push(String(n).padStart(3, "0") + "12", String(n));
  for (const z of zips) assert.equal(getShipCost(z), original(z), `zip ${JSON.stringify(z)}`);
});

test("shippingFor: pickup and irvine are free and known", () => {
  assert.deepEqual(shippingFor("buena_park", "", 20), { shipping: 0, shipKnown: true });
  assert.deepEqual(shippingFor("irvine", "", 20), { shipping: 0, shipKnown: true });
});

test("shippingFor: delivery uses the ZIP rate below the free line and is free at it", () => {
  assert.deepEqual(shippingFor("delivery", "92618", 149.99), { shipping: 9, shipKnown: true });
  assert.deepEqual(shippingFor("delivery", "92618", 150), { shipping: 0, shipKnown: true });
});

test("shippingFor: delivery without a 3-digit ZIP is not known yet under the free line", () => {
  assert.deepEqual(shippingFor("delivery", "", 20), { shipping: 0, shipKnown: false });
  assert.deepEqual(shippingFor("delivery", "92", 20), { shipping: 0, shipKnown: false });
  assert.deepEqual(shippingFor("delivery", "", 150), { shipping: 0, shipKnown: true });
});

test("shippingFor: a given rate replaces the ZIP lookup", () => {
  assert.deepEqual(shippingFor("delivery", "", 20, 11), { shipping: 11, shipKnown: true });
  assert.deepEqual(shippingFor("delivery", "", 160, 11), { shipping: 0, shipKnown: true });
});

test("shippingFor: a negative or non-finite rate is ignored and the ZIP is looked up", () => {
  for (const bad of [-5, -0.01, NaN, Infinity, -Infinity, "11", undefined]) {
    assert.deepEqual(shippingFor("delivery", "92618", 20, bad), { shipping: 9, shipKnown: true }, String(bad));
  }
  assert.deepEqual(shippingFor("delivery", "92", 20, -5), { shipping: 0, shipKnown: false });
  assert.deepEqual(shippingFor("delivery", "92618", 20, 0), { shipping: 0, shipKnown: true }, "a zero rate is allowed");
});
