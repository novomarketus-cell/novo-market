// "얼바인 픽업" (irvine_pickup): the customer picks it, pays no shipping, and gives an address. The shop may later
// decide to bring the order (setMethod irvine). Nothing a customer sees before that says the shop delivers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { METHODS, missingFor, methodsFor } from "../src/fulfill.js";
import { createPayload, keepRequestId, checkoutErrors } from "../src/orderForm.js";
import { shippingFor } from "../src/shipping.js";
import { cleanInput, planCreate, planAdmin, publicView } from "../server/lifecycle.js";
import { autoMailContent, sampleOrder } from "../server/mailTemplates.js";
import { pdfModel } from "../server/orderPdf.js";
import { previewMail } from "../server/autoMail.js";
import { isShip, inTab, nextStep, handWord, addressLine, noticeText, outsideIrvine } from "../src/admin/adminLogic.js";
import { shippingOrders } from "../src/csv.js";

const NOW = 1_800_000_000_000;
const home = { name: "TEST BUYER", address: "1 ZZ ST", city: "IRVINE", state: "CA", zip: "92618", gateCode: "" };
const order = over => ({
  status: "confirmed", stockDeducted: true, deliveryMethod: "irvine_pickup", customer: home, lang: "ko", orderNum: "NM-1", token: "t".repeat(43),
  items: [{ id: "puff", name: "Puff", price: 20, qty: 1 }], subtotal: 20, discount: 0, shipping: 0, total: 20, trackingNum: "",
  email: "a@example.test", updatedAt: NOW - 5000, ...over,
});
const form = over => ({
  name: "test buyer", phone: "714-555-0100", email: "a@example.test", deliveryMethod: "irvine_pickup",
  address: "1 zz st", addr2: "apt 2", city: "irvine", state: "ca", zip: "92618", gateCode: "gate-1",
  lang: "ko", requestId: "r".repeat(32), expectedTotal: 20, lines: [{ id: "puff", qty: 1 }], ...over,
});
const products = { puff: { nameKo: "Puff", price: 20, stock: 5, active: true } };
const brought = over => order({ fulfillMethod: "irvine", methodChangedAt: NOW, ...over });
// Words that would announce a delivery, the home address or opening hours.
const NOT_SAID = /배달|가져다|얼바인 주소|영업시간|집|Oslo|부에나|Buena|deliver|bring|drop-off|Hours|undefined/i;

test("the method exists next to the old ones and costs no shipping", () => {
  assert.deepEqual(METHODS, ["delivery", "irvine", "buena_park", "irvine_pickup"]);
  assert.deepEqual(shippingFor("irvine_pickup", "92618", 20), { shipping: 0, shipKnown: true });
  assert.deepEqual(shippingFor("irvine_pickup", "90001", 20), { shipping: 0, shipKnown: true });
});

test("the form asks for a street, city, state and a 5-digit ZIP, no gate code", () => {
  const who = { name: "J", phone: "7145550100", email: "a@b.co" };
  assert.deepEqual(checkoutErrors(who, "irvine_pickup"), { addr: "addr", city: "city", state: "state", zip: "zip" });
  assert.deepEqual(checkoutErrors({ ...who, addr: "1 A", city: "IRVINE", state: "CA", zip: "9261" }, "irvine_pickup"), { zip: "zip" });
  assert.deepEqual(checkoutErrors({ ...who, addr: "1 A", city: "IRVINE", state: "CA", zip: "92618" }, "irvine_pickup"), {});
});

test("the request body carries the apt line, and the ZIP counts as part of the order", () => {
  const info = { name: "J", phone: "7145550100", email: "a@b.co", addr: "1 A", addr2: "APT 2", city: "IRVINE", state: "CA", zip: "92618" };
  const args = { lines: [{ id: "puff", qty: 1 }], info, deliveryMethod: "irvine_pickup", coupon: null, lang: "ko", expectedTotal: 20 };
  assert.equal(createPayload(args).addr2, "APT 2");
  let n = 0;
  const make = () => `id-${++n}`;
  const first = keepRequestId(null, createPayload(args), make);
  for (const change of [{ zip: "92620" }, { addr2: "APT 3" }, { addr: "2 A" }]) {
    assert.notEqual(keepRequestId(first, createPayload({ ...args, info: { ...info, ...change } }), make).id, first.id, JSON.stringify(change));
  }
  assert.equal(keepRequestId(first, createPayload({ ...args, info: { ...info, gateCode: "#1" } }), make).id, first.id);
});

test("the server requires the address and ZIP, drops the gate code, and accepts any town", () => {
  const ok = cleanInput(form());
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(ok.input.address, "1 ZZ ST");
  assert.equal(ok.input.addr2, "APT 2");
  assert.equal(ok.input.zip, "92618");
  assert.equal(ok.input.gateCode, "");
  for (const [field, over] of [["address", { address: "" }], ["city", { city: " " }], ["state", { state: "" }], ["zip", { zip: "" }], ["zip", { zip: "9261a" }]]) {
    assert.deepEqual(cleanInput(form(over)), { ok: false, code: "bad_input", detail: { field } }, JSON.stringify(over));
  }
  assert.ok(cleanInput(form({ city: "los angeles", zip: "90001" })).ok);
});

test("an order placed this way has no shipping", () => {
  const { input } = cleanInput(form());
  const r = planCreate({ input, products, promo: null, code: "NM-1", token: "t".repeat(43), now: NOW, openUnpaid: 0 });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.order.shipping, 0);
  assert.equal(r.order.total, 20);
  assert.equal(r.order.customer.zip, "92618");
  assert.equal(publicView(r.order, NOW).shipRate, 0);
});

test("only an order placed this way can be switched to it", () => {
  assert.deepEqual(methodsFor(order()), ["delivery", "irvine", "buena_park", "irvine_pickup"]);
  assert.deepEqual(methodsFor(order({ deliveryMethod: "delivery" })), ["delivery", "irvine", "buena_park"]);
  assert.equal(planAdmin(order({ deliveryMethod: "delivery" }), "setMethod", { method: "irvine_pickup" }, {}, NOW).code, "bad_input");
  const toBring = planAdmin(order(), "setMethod", { method: "irvine" }, {}, NOW);
  assert.ok(toBring.ok, JSON.stringify(toBring));
  assert.deepEqual(toBring.patch, { fulfillMethod: "irvine", methodChangedAt: NOW });
  assert.ok(planAdmin(brought(), "setMethod", { method: "irvine_pickup" }, {}, NOW).ok);
  assert.deepEqual(missingFor(order(), "delivery"), []);
  assert.deepEqual(missingFor(order(), "irvine"), []);
});

test("admin: handled like a pickup, the address shows, the next step hands it over", () => {
  assert.equal(isShip(order()), false);
  assert.equal(inTab(order(), "pickup", NOW), true);
  assert.equal(addressLine(order()), "1 ZZ ST, IRVINE, CA 92618");
  for (const o of [order({ status: "preparing" }), brought({ status: "preparing" })]) {
    assert.deepEqual(nextStep(o), { k: "pickdone", label: "전달 완료" });
    assert.equal(handWord(o), "전달");
  }
  assert.equal(handWord(order({ deliveryMethod: "irvine" })), "배달");
  assert.equal(handWord(order({ deliveryMethod: "buena_park" })), "픽업");
  assert.equal(handWord(order({ fulfillMethod: "buena_park" })), "픽업");
});

test("admin: an address outside Irvine is marked, by ZIP, only for this kind of order", () => {
  const at = zip => order({ customer: { ...home, zip } });
  for (const zip of ["92602", "92603", "92604", "92606", "92612", "92614", "92617", "92618", "92620", "92697"]) assert.equal(outsideIrvine(at(zip)), false, zip);
  for (const zip of ["90001", "92630", "92660", "92782"]) assert.equal(outsideIrvine(at(zip)), true, zip);
  assert.equal(outsideIrvine(brought({ customer: { ...home, zip: "90001" } })), true);
  assert.equal(outsideIrvine(order({ fulfillMethod: "delivery", customer: { ...home, zip: "90001" } })), false);
  assert.equal(outsideIrvine(order({ deliveryMethod: "delivery", customer: { ...home, zip: "90001" } })), false);
  assert.equal(outsideIrvine(order({ deliveryMethod: "irvine", customer: { ...home, zip: "" } })), false);
});

test("the copied notices never print undefined", () => {
  for (const lang of ["ko", "en"]) {
    for (const reason of ["soon", "stock", "off", "other"]) {
      const s = noticeText(order(), "ship", reason, lang);
      assert.doesNotMatch(s, /undefined|Ground|Buena|부에나/);
      assert.match(s, lang === "en" ? /place and time/ : /장소와 시간/);
    }
    assert.doesNotMatch(noticeText(order(), "pay", "soon", lang), /undefined/);
  }
});

test("the CSV for the shipping program holds parcels only", () => {
  const rows = [
    order({ orderNum: "A", deliveryMethod: "delivery" }),
    order({ orderNum: "B" }),
    order({ orderNum: "C", deliveryMethod: "buena_park" }),
    order({ orderNum: "D", deliveryMethod: "irvine" }),
    order({ orderNum: "E", deliveryMethod: "delivery", fulfillMethod: "irvine" }),
    order({ orderNum: "F", fulfillMethod: "delivery" }),
    order({ orderNum: "G", deliveryMethod: "delivery", status: "preparing" }),
    order({ orderNum: "H", deliveryMethod: "delivery", status: "shipped" }),
  ];
  assert.deepEqual(shippingOrders(rows).map(o => o.orderNum), ["A", "F", "G"]);
});

test("mails before any decision say only that the place and time will be told", () => {
  for (const lang of ["ko", "en"]) {
    const later = lang === "en" ? /We'll tell you the place and time after you order\./ : /장소와 시간은 주문 후 알려드려요\./;
    for (const type of ["order", "receipt", "notFound"]) {
      const { subject, text } = autoMailContent(type, order({ lang }));
      assert.doesNotMatch(`${subject}\n${text}`, NOT_SAID, `${type} ${lang}`);
      assert.doesNotMatch(text, /배송비|Shipping/);
    }
    assert.match(autoMailContent("receipt", order({ lang })).text, later);
    assert.doesNotMatch(autoMailContent("receipt", order({ lang, status: "delivered" })).text, later);
    const back = autoMailContent("methodChanged", order({ lang }));
    assert.match(back.text, later);
    assert.doesNotMatch(`${back.subject}\n${back.text}`, NOT_SAID);
    assert.doesNotMatch(back.text, /택배|parcel/);
  }
});

test("the mail that says the shop will bring it, only to that customer's order", () => {
  const ko = autoMailContent("methodChanged", brought());
  assert.equal(ko.subject, "[NOVO MARKET] 주문 NM-1, 저희가 가져다드릴게요");
  assert.match(ko.text, /저희가 가져다드릴게요/);
  const en = autoMailContent("methodChanged", brought({ lang: "en" }));
  assert.equal(en.subject, "[NOVO MARKET] We'll bring order NM-1 to you");
  for (const s of [ko.text, en.text]) assert.doesNotMatch(s, /ZZ ST|92618|TEST BUYER|영업시간|Hours|1~2|1 to 2|undefined/);
  // a parcel order switched to a drop-off keeps the usual change mail
  assert.match(autoMailContent("methodChanged", brought({ deliveryMethod: "delivery" })).subject, /받는 방법이 바뀌었어요/);
});

test("the PDFs name it and never say delivery, hours or Buena Park", () => {
  const all = m => [m.title, ...m.meta, ...m.head, ...m.rows.flat(), ...m.sums.flat(), ...m.sections.flatMap(s => [s.title, ...s.lines])].join("\n");
  for (const lang of ["ko", "en"]) {
    for (const kind of ["order", "receipt"]) {
      const s = all(pdfModel(kind, order({ lang }), NOW));
      assert.match(s, lang === "en" ? /Irvine pickup/ : /얼바인 픽업/);
      assert.match(s, lang === "en" ? /place and time/ : /장소와 시간/);
      assert.doesNotMatch(s, NOT_SAID, `${kind} ${lang}`);
    }
    assert.doesNotMatch(all(pdfModel("receipt", order({ lang, status: "delivered" }), NOW)), /place and time|장소와 시간/);
    assert.doesNotMatch(all(pdfModel("receipt", brought({ lang }), NOW)), /배달|undefined|place and time|장소와 시간/);
  }
});

test("the admin can preview the new mails", () => {
  for (const lang of ["ko", "en"]) {
    for (const type of ["order", "receipt"]) assert.ok(previewMail({ type, lang, method: "irvine_pickup", now: NOW }).ok, type);
    const bring = previewMail({ type: "methodChanged", lang, method: "bring", now: NOW });
    assert.ok(bring.ok, JSON.stringify(bring));
    assert.match(bring.subject, lang === "en" ? /We'll bring order/ : /가져다드릴게요/);
    assert.equal(previewMail({ type: "receipt", lang, method: "bring", now: NOW }).ok, false);
  }
  assert.equal(sampleOrder({ type: "receipt", lang: "ko", method: "irvine_pickup", now: NOW }).shipping, 0);
});
