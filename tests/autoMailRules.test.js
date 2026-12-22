// Which automatic mail fits which order, and how its record reads on the admin screens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_TYPES, SENDING_FRESH_MS, autoMailFits, autoMailState, autoMailRows, autoMailProblems, trackUrl } from "../src/autoMailRules.js";

const NOW = 1_800_000_000_000;
const order = over => ({ status: "pending_payment", deliveryMethod: "delivery", trackingNum: "", email: "a@example.test", ...over });

test("the types", () => assert.deepEqual(AUTO_TYPES, ["order", "receipt", "shipped", "notFound", "methodChanged"]));

test("an order mail fits only an unpaid order, a receipt only a paid one", () => {
  const statuses = ["pending_payment", "payment_submitted", "confirmed", "preparing", "shipped", "delivered", "cancelled"];
  assert.deepEqual(statuses.filter(status => autoMailFits(order({ status }), "order")), ["pending_payment"]);
  assert.deepEqual(statuses.filter(status => autoMailFits(order({ status }), "receipt")), ["confirmed", "preparing", "shipped", "delivered"]);
  assert.equal(autoMailFits(order(), "nonsense"), false);
});

test("a shipping mail needs a parcel delivery, a tracking number and a shipped order", () => {
  const shipped = over => order({ status: "shipped", trackingNum: "1Z999", ...over });
  assert.equal(autoMailFits(shipped(), "shipped"), true);
  assert.equal(autoMailFits(shipped({ status: "delivered" }), "shipped"), true);
  assert.equal(autoMailFits(shipped({ deliveryMethod: undefined }), "shipped"), true); // an old order without the field
  assert.equal(autoMailFits(shipped({ deliveryMethod: "" }), "shipped"), true);
  assert.equal(autoMailFits(shipped({ deliveryMethod: "buena_park" }), "shipped"), false);
  assert.equal(autoMailFits(shipped({ deliveryMethod: "irvine" }), "shipped"), false);
  assert.equal(autoMailFits(shipped({ trackingNum: "  " }), "shipped"), false);
  assert.equal(autoMailFits(shipped({ status: "preparing" }), "shipped"), false);
});

test("a record left on 'sending' for over two minutes counts as failed", () => {
  const rec = r => order({ autoMail: { order: r } });
  assert.equal(autoMailState(order(), "order", NOW), null);
  assert.equal(autoMailState(rec({ state: "sent", at: NOW }), "order", NOW), "sent");
  assert.equal(autoMailState(rec({ state: "limit", at: NOW }), "order", NOW), "limit");
  assert.equal(autoMailState(rec({ state: "sending", at: NOW - SENDING_FRESH_MS + 1000 }), "order", NOW), "sending");
  assert.equal(autoMailState(rec({ state: "sending", at: NOW - SENDING_FRESH_MS - 1 }), "order", NOW), "failed");
  assert.equal(SENDING_FRESH_MS, 120000);
});

test("problems: only failed or limited mails that can still be sent", () => {
  const failed = { state: "failed", at: NOW };
  assert.deepEqual(autoMailProblems(order({ autoMail: { order: failed } }), NOW), [{ type: "order", state: "failed" }]);
  assert.deepEqual(autoMailProblems(order({ status: "confirmed", autoMail: { order: failed, receipt: { state: "limit", at: NOW } } }), NOW), [{ type: "receipt", state: "limit" }]);
  assert.deepEqual(autoMailProblems(order({ status: "cancelled", autoMail: { order: failed, receipt: failed } }), NOW), []);
  assert.deepEqual(autoMailProblems(order({ email: "", autoMail: { order: failed } }), NOW), []);
});

test("rows of an order's detail: what was recorded plus the mail of the current step, with a send button only when it fits", () => {
  const brief = o => autoMailRows(o, NOW).map(r => [r.type, r.state, r.canSend]);
  assert.deepEqual(brief(order()), [["order", null, true]]);
  assert.deepEqual(brief(order({ status: "payment_submitted" })), []);
  assert.deepEqual(brief(order({ status: "confirmed", autoMail: { order: { state: "sent", at: NOW } } })), [["order", "sent", false], ["receipt", null, true]]);
  // shipped without a number, the number typed in later: the shipping mail is offered
  assert.deepEqual(brief(order({ status: "shipped", trackingNum: "1Z9" })), [["shipped", null, true]]);
  assert.deepEqual(brief(order({ status: "shipped" })), []);
  assert.deepEqual(brief(order({ status: "shipped", trackingNum: "1Z9", deliveryMethod: "buena_park" })), []);
  assert.deepEqual(brief(order({ email: "" })), []);
  assert.deepEqual(brief(order({ autoMail: { order: { state: "sending", at: NOW } } })), [["order", "sending", false]]);
});

test("tracking links are built like the shop's other screens", () => {
  assert.equal(trackUrl(" 1z999AA10123456784 "), "https://www.ups.com/track?tracknum=1z999AA10123456784");
  assert.equal(trackUrl("94001118992231975678"), "https://tools.usps.com/go/TrackConfirmAction?tLabels=94001118992231975678");
  assert.equal(trackUrl("123456789012"), "https://www.fedex.com/fedextrack/?trknbr=123456789012");
});

test("a not-found mail fits only an unpaid order the owner marked as not found", () => {
  assert.equal(autoMailFits(order({ notFoundAt: NOW }), "notFound"), true);
  assert.equal(autoMailFits(order(), "notFound"), false);
  assert.equal(autoMailFits(order({ notFoundAt: null }), "notFound"), false);
  assert.equal(autoMailFits(order({ status: "payment_submitted", notFoundAt: NOW }), "notFound"), false);
});

test("a not-found record counts only for the time it was written for", () => {
  const rec = { notFound: { state: "sent", at: NOW, for: 100 } };
  assert.equal(autoMailState(order({ notFoundAt: 100, autoMail: rec }), "notFound", NOW), "sent");
  assert.equal(autoMailState(order({ notFoundAt: 200, autoMail: rec }), "notFound", NOW), null);
  assert.deepEqual(autoMailRows(order({ notFoundAt: 200, autoMail: rec }), NOW).map(r => [r.type, r.state, r.canSend]),
    [["order", null, true], ["notFound", null, true]]);
});

test("an order mail sent before the link was reissued can be sent again", () => {
  const sent = at => order({ linkReissuedAt: 100, autoMail: { order: { state: "sent", at } } });
  assert.equal(autoMailState(sent(99), "order", NOW), null);
  assert.equal(autoMailState(sent(100), "order", NOW), "sent");
  assert.equal(autoMailState(sent(101), "order", NOW), "sent");
});
