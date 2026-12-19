// The migration script against the Firestore emulator: `npm run test:emu`. Old-shape orders with fake data only.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Timestamp } from "firebase-admin/firestore";
import { isValidCode } from "../../server/orderCode.js";
import { summarizeOrders } from "../../scripts/orders-report.mjs";
import { requireEmulators, db, clearFirestore, seedOrder } from "./helpers.js";

const SCRIPT = fileURLToPath(new URL("../../scripts/migrate-phase1.mjs", import.meta.url));
const run = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { PATH: process.env.PATH, FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST, GCLOUD_PROJECT: process.env.GCLOUD_PROJECT || "demo-novo" },
    encoding: "utf8", timeout: 60000,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const num = (out, label) => Number(out.match(new RegExp(`${label}: (\\d+)`))[1]);
const created = Timestamp.fromMillis(Date.parse("2026-11-01T00:00:00Z"));
// The old customer page wrote no token, code or derived status fields.
const seedOld = data => seedOrder({ token: undefined, createdAt: created, ...data });

let ids;
before(requireEmulators);
beforeEach(async () => {
  await clearFirestore();
  ids = {
    unpaid: await seedOld({ status: "pending_payment", stockDeducted: false }),
    heldUnpaid: await seedOld({ status: "pending_payment", stockDeducted: true }),
    submitted: await seedOld({ status: "payment_submitted", stockDeducted: true }),
    unknown: await seedOld({ status: "payment_submitted" }),
    cancelledTrue: await seedOld({ status: "cancelled", stockDeducted: true }),
    noNum: await seedOld({ status: "delivered", stockDeducted: true, orderNum: undefined }),
    malformed: await seedOld({ status: "confirmed", stockDeducted: false, items: undefined }),
  };
});

const orderData = async id => (await db().doc(`orders/${id}`).get()).data();

test("dry run writes nothing and prints counts only", async () => {
  const before = await Promise.all(Object.values(ids).map(orderData));
  const out = run();
  assert.match(out, /dry run/);
  assert.equal(num(out, "to migrate"), 6);
  assert.equal(num(out, "malformed \\(left alone\\)"), 1);
  for (const s of ["OLD BUYER", "OLD ST", "555-0000", "example.test", "NM-", ...Object.values(ids)]) assert.equal(out.includes(s), false, s);
  assert.deepEqual(await Promise.all(Object.values(ids).map(orderData)), before);
  assert.equal((await db().collection("orderCodes").get()).size, 0);
});

test("--apply twice: the second run has nothing to do; codes are unique and reserved; one event each", async () => {
  const before = Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, await orderData(id)])));
  const first = run("--apply");
  assert.equal(num(first, "migrated"), 6, first);
  assert.equal(num(first, "malformed \\(left alone\\)"), 1);
  assert.equal(num(first, "failed"), 0);

  const second = run("--apply");
  assert.equal(num(second, "migrated"), 0, second);
  assert.equal(num(second, "nothing to do"), 6);
  assert.equal(num(second, "malformed \\(left alone\\)"), 1);
  for (const s of ["OLD BUYER", "example.test", "NM-", ...Object.values(ids)]) assert.equal(first.includes(s) || second.includes(s), false, s);

  const codes = new Set();
  for (const [k, id] of Object.entries(ids)) {
    const o = await orderData(id);
    const events = await db().collection(`orders/${id}/events`).get();
    if (k === "malformed") {
      assert.deepEqual(o, before[k]);
      assert.equal(events.size, 0);
      continue;
    }
    // Only new fields were added; every old field is unchanged.
    for (const [f, v] of Object.entries(before[k])) assert.deepEqual(o[f], v, `${k}.${f}`);
    assert.match(o.token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(isValidCode(o.code), k);
    assert.ok(o.migratedAt instanceof Timestamp);
    codes.add(o.code);
    assert.deepEqual((await db().doc(`orderCodes/${o.code}`).get()).data(), { orderId: id });
    assert.equal(events.size, 1, k);
    const ev = events.docs[0].data();
    assert.equal(ev.type, "migrated");
    assert.equal(ev.actor, "script");
    assert.equal(ev.from, before[k].status);
    assert.equal(ev.to, before[k].status);
    assert.ok(ev.at instanceof Timestamp);
  }
  assert.equal(codes.size, 6);
  assert.equal((await db().collection("orderCodes").get()).size, 6);

  const o = Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, await orderData(id)])));
  assert.equal(o.unpaid.legacyReview, "unpaid");
  assert.equal(o.unpaid.payDeadline, undefined);
  assert.equal(o.heldUnpaid.legacyReview, undefined);
  assert.ok(o.heldUnpaid.payDeadline instanceof Timestamp);
  assert.equal(o.unknown.legacyReview, "unknown");
  assert.equal(o.submitted.paymentStatus, "submitted");
  assert.equal(o.cancelledTrue.stockDeducted, true);
  assert.equal(o.cancelledTrue.legacyReview, undefined);
  assert.equal(o.cancelledTrue.paymentStatus, "unpaid");
  assert.equal(o.cancelledTrue.fulfillmentStatus, "cancelled");
  assert.equal(o.noNum.orderNum, o.noNum.code);
  assert.match(o.unpaid.orderNum, /^NM-/);
});

test("the dry run's status counts match orders-report", async () => {
  const out = run();
  const docs = (await db().collection("orders").get()).docs.map(d => d.data());
  const report = summarizeOrders(docs);
  for (const [status, n] of Object.entries(report.byStatus)) assert.match(out, new RegExp(`  ${status.padEnd(18)} ${n}\\n`), status);
  assert.equal(num(out, "cancelled but stockDeducted=true \\(left as is\\)"), report.inactiveStockTrue);
});
