// The method an order is really handed over with (fulfillMethod) next to the one it was priced with (deliveryMethod).
import { test } from "node:test";
import assert from "node:assert/strict";
import { METHODS, originalMethod, fulfillMethodOf, methodChanged, missingFor, canChangeMethod } from "../src/fulfill.js";
import { planAdmin, planCustomer, publicView } from "../server/lifecycle.js";
import { autoMailFits, autoMailState, autoMailRows } from "../src/autoMailRules.js";
import { autoMailContent } from "../server/mailTemplates.js";
import { isShip, methodOk, inTab, nextStep, addressLine, noticeText } from "../src/admin/adminLogic.js";
import { shippingRow } from "../src/csv.js";

const NOW = 1_800_000_000_000;
const home = { name: "TEST BUYER", address: "1 ZZ ST", city: "IRVINE", state: "CA", zip: "92618", gateCode: "" };
const order = over => ({
  status: "confirmed", stockDeducted: true, deliveryMethod: "delivery", customer: home, lang: "ko", orderNum: "NM-1", token: "t".repeat(43),
  items: [{ id: "puff", name: "Puff", price: 20, qty: 1 }], subtotal: 20, discount: 0, shipping: 9, total: 29, trackingNum: "",
  email: "a@example.test", updatedAt: NOW - 5000, ...over,
});
const change = (o, method, now = NOW) => {
  const r = planAdmin(o, "setMethod", { method }, {}, now);
  assert.ok(r.ok, JSON.stringify(r));
  return { ...o, ...r.patch };
};

test("the real method is fulfillMethod, else the ordered one, else delivery", () => {
  assert.deepEqual(METHODS, ["delivery", "irvine", "buena_park", "irvine_pickup"]);
  assert.equal(fulfillMethodOf({}), "delivery");
  assert.equal(fulfillMethodOf({ deliveryMethod: "irvine" }), "irvine");
  assert.equal(fulfillMethodOf(order({ fulfillMethod: "buena_park" })), "buena_park");
  assert.equal(originalMethod(order({ fulfillMethod: "buena_park" })), "delivery");
  assert.equal(methodChanged(order()), false);
  assert.equal(methodChanged(order({ fulfillMethod: "irvine" })), true);
  assert.equal(methodChanged(order({ fulfillMethod: "delivery" })), false);
});

test("what a method needs: a parcel a full address with ZIP, a drop-off a street, pickup nothing", () => {
  const pickup = order({ deliveryMethod: "buena_park", customer: { name: "A", address: "", city: "", state: "", zip: "" } });
  assert.deepEqual(missingFor(pickup, "delivery"), ["address", "city", "state", "zip"]);
  assert.deepEqual(missingFor(pickup, "irvine"), ["address"]);
  assert.deepEqual(missingFor(pickup, "buena_park"), []);
  const dropOff = order({ deliveryMethod: "irvine", customer: { ...home, zip: "" } });
  assert.deepEqual(missingFor(dropOff, "delivery"), ["zip"]);
  assert.deepEqual(missingFor(order(), "delivery"), []);
  // going back to the ordered method is always possible: the order was accepted that way
  assert.deepEqual(missingFor(order({ deliveryMethod: "irvine", fulfillMethod: "buena_park", customer: { name: "A" } }), "irvine"), []);
});

test("only an order that has not been handed over can be changed", () => {
  for (const status of ["confirmed", "preparing"]) {
    assert.equal(canChangeMethod(order({ status })), true, status);
    assert.equal(planAdmin(order({ status }), "setMethod", { method: "irvine" }, {}, NOW).ok, true, status);
  }
  for (const status of ["pending_payment", "payment_submitted", "shipped", "delivered", "cancelled"]) {
    assert.equal(canChangeMethod(order({ status })), false, status);
    assert.equal(planAdmin(order({ status }), "setMethod", { method: "irvine" }, {}, NOW).code, "bad_transition", status);
  }
});

test("a change writes the new method and its time only: no money, status, stock or updatedAt", () => {
  const r = planAdmin(order(), "setMethod", { method: "irvine" }, {}, NOW);
  assert.deepEqual(r.patch, { fulfillMethod: "irvine", methodChangedAt: NOW });
  assert.deepEqual(r.writes, {});
  assert.deepEqual(r.stockLog, []);
  assert.deepEqual(r.events, [{ at: NOW, actor: "admin", type: "setMethod", from: "confirmed", to: "confirmed", detail: { from: "delivery", to: "irvine" } }]);
});

test("there and back again keeps the ordered method, and each step is logged", () => {
  let o = order();
  const log = [];
  for (const [i, method] of ["irvine", "delivery", "buena_park"].entries()) {
    const r = planAdmin(o, "setMethod", { method }, {}, NOW + i);
    log.push(r.events[0].detail);
    o = { ...o, ...r.patch };
  }
  assert.deepEqual(log, [{ from: "delivery", to: "irvine" }, { from: "irvine", to: "delivery" }, { from: "delivery", to: "buena_park" }]);
  assert.equal(o.deliveryMethod, "delivery");
  assert.equal(o.fulfillMethod, "buena_park");
  assert.equal(o.total, 29);
});

test("refusals: unknown method, the same method, no address", () => {
  assert.equal(planAdmin(order(), "setMethod", { method: "drone" }, {}, NOW).code, "bad_input");
  assert.equal(planAdmin(order(), "setMethod", { method: "delivery" }, {}, NOW).code, "same_method");
  const r = planAdmin(order({ deliveryMethod: "buena_park", customer: { name: "A" } }), "setMethod", { method: "irvine" }, {}, NOW);
  assert.equal(r.code, "no_address");
  assert.deepEqual(r.detail, { missing: ["address"] });
});

test("a customer's item edit still prices with the ordered method", () => {
  // cannot happen today (no change before the payment is confirmed); the rule holds all the same
  const o = order({ status: "pending_payment", payDeadline: NOW + 1000, fulfillMethod: "buena_park" });
  const products = { puff: { nameKo: "Puff", price: 20, stock: 5, active: true } };
  const r = planCustomer(o, "edit", { lines: [{ id: "puff", qty: 2 }] }, products, NOW);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.patch.shipping, 9);
  assert.equal(r.patch.total, 49);
});

test("the customer view carries both methods; a number typed before a hand-over is not shown", () => {
  const o = change(order({ status: "preparing", trackingNum: "1Z999" }), "irvine");
  const v = publicView(o, NOW);
  assert.equal(v.deliveryMethod, "delivery");
  assert.equal(v.fulfillMethod, "irvine");
  assert.equal(v.shipRate, 9);
  assert.equal(v.trackingNum, "");
  assert.ok(!("methodChangedAt" in v));
  assert.equal(publicView(order(), NOW).fulfillMethod, "delivery");
});

test("admin screens follow the real method", () => {
  const o = change(order(), "irvine");
  assert.equal(isShip(o), false);
  assert.equal(methodOk(o, "pickup"), true);
  assert.equal(inTab(o, "pickup", NOW), true);
  assert.equal(inTab(o, "ship", NOW), false);
  assert.equal(nextStep({ ...o, status: "preparing" }).label, "배달 완료");
  assert.equal(addressLine(change(order(), "buena_park")), "부에나파크 픽업");
  assert.equal(shippingRow(o)[12], "irvine");
  assert.equal(isShip(change(order({ deliveryMethod: "irvine" }), "delivery")), true);
});

test("the copied shipping notice does not promise a parcel to a hand-over", () => {
  for (const lang of ["ko", "en"]) {
    assert.match(noticeText(order(), "ship", "soon", lang), /Ground/);
    for (const method of ["irvine", "buena_park"]) assert.doesNotMatch(noticeText(change(order(), method), "ship", "soon", lang), /Ground/, method);
  }
});

test("shipping mail only for a real parcel", () => {
  const shipped = over => order({ status: "shipped", trackingNum: "1Z999", ...over });
  assert.equal(autoMailFits(shipped({ fulfillMethod: "irvine" }), "shipped"), false);
  assert.equal(autoMailFits(shipped({ deliveryMethod: "buena_park", fulfillMethod: "delivery" }), "shipped"), true);
});

test("the method-change mail: one record per change", () => {
  assert.equal(autoMailFits(order(), "methodChanged"), false);
  const o = change(order(), "irvine");
  assert.equal(autoMailFits(o, "methodChanged"), true);
  assert.equal(autoMailFits({ ...o, status: "shipped" }, "methodChanged"), false);
  const sent = { ...o, autoMail: { methodChanged: { state: "sent", at: NOW, for: NOW } } };
  assert.equal(autoMailState(sent, "methodChanged", NOW), "sent");
  assert.equal(autoMailState(change(sent, "delivery", NOW + 1), "methodChanged", NOW + 1), null);
  assert.ok(autoMailRows(o, NOW).some(r => r.type === "methodChanged" && r.canSend));
});

test("mail words follow the real method, the shipping amount line the ordered one", () => {
  for (const lang of ["ko", "en"]) {
    const o = change(order({ lang }), "irvine");
    const receipt = autoMailContent("receipt", o).text;
    assert.match(receipt, lang === "en" ? /Shipping: \$9\.00/ : /배송비: \$9\.00/);
    assert.doesNotMatch(receipt, /Ground/);
    assert.match(receipt, lang === "en" ? /bring it to you ourselves/ : /직접 가져다드려요/);
    const toParcel = autoMailContent("receipt", change(order({ lang, deliveryMethod: "irvine", shipping: 0, total: 20 }), "delivery")).text;
    assert.match(toParcel, /Ground/);
    assert.doesNotMatch(toParcel, lang === "en" ? /Shipping:/ : /배송비:/);
  }
});

test("method-change mail: what it says, and nothing the customer typed", () => {
  const words = { delivery: [/택배로 보내/, /by parcel/], irvine: [/직접 가져다드려요/, /ourselves/], buena_park: [/6905 Oslo Circle[\s\S]*토 8AM/, /6905 Oslo Circle[\s\S]*Sat 8AM/] };
  for (const [method, [ko, en]] of Object.entries(words)) {
    for (const [lang, re] of [["ko", ko], ["en", en]]) {
      const { subject, text } = autoMailContent("methodChanged", order({ lang, fulfillMethod: method }));
      assert.match(subject, /NM-1/);
      assert.match(text, re);
      assert.doesNotMatch(text, /ZZ ST|TEST BUYER|92618|1~2|1 to 2/);
    }
  }
});
