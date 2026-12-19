// Pure checks for scripts/migrate-phase1.mjs (synthetic data only, no Firebase).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { planMigration, summarizeMigration, dryRunText, NEW_FIELDS } from "../scripts/migrate-phase1.mjs";
import { PAY_WINDOW_MS } from "../server/lifecycle.js";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const TS = { toMillis: () => NOW - 86400000 * 30 }; // a Firestore Timestamp-like createdAt
const IDS = { token: "t".repeat(43), code: "N-12340" };
// An order the way the old customer page wrote it: no token, code or derived status fields.
const old = (status, stockDeducted, extra = {}) => {
  const o = {
    orderNum: "NM-ABC123", status, items: [{ id: "puff", name: "Puff", price: 20, qty: 1 }], total: 29,
    customer: { name: "JANE TESTER", address: "9 FAKE LANE", city: "IRVINE", state: "CA", zip: "92618" },
    phone: "(714) 555-0199", email: "jane.tester@example.test", createdAt: TS, ...extra,
  };
  if (stockDeducted !== "missing") o.stockDeducted = stockDeducted;
  return o;
};
const review = (status, sd) => planMigration(old(status, sd), NOW).patch.legacyReview;

test("legacyReview: false + pending_payment is unpaid", () => {
  assert.equal(review("pending_payment", false), "unpaid");
});

test("legacyReview: false + payment_submitted, confirmed or preparing is owed", () => {
  for (const s of ["payment_submitted", "confirmed", "preparing"]) assert.equal(review(s, false), "owed", s);
});

test("legacyReview: a missing field on an active order is unknown (payment_submitted included)", () => {
  for (const s of ["pending_payment", "payment_submitted", "confirmed", "preparing"]) assert.equal(review(s, "missing"), "unknown", s);
});

test("legacyReview: stockDeducted true on an active order gets no flag", () => {
  for (const s of ["pending_payment", "payment_submitted", "confirmed", "preparing"])
    assert.equal("legacyReview" in planMigration(old(s, true), NOW).patch, false, s);
});

test("statuses shipped/delivered/cancelled are never flagged", () => {
  for (const s of ["shipped", "delivered", "cancelled"])
    for (const sd of [true, false, "missing"]) assert.equal("legacyReview" in planMigration(old(s, sd), NOW).patch, false, `${s} ${sd}`);
});

test("paymentStatus and fulfillmentStatus come from the status; cancelled is unpaid with no refund flag", () => {
  assert.deepEqual(pick(planMigration(old("payment_submitted", true), NOW).patch), { paymentStatus: "submitted", fulfillmentStatus: "none" });
  assert.deepEqual(pick(planMigration(old("preparing", true), NOW).patch), { paymentStatus: "confirmed", fulfillmentStatus: "preparing" });
  assert.deepEqual(pick(planMigration(old("cancelled", true), NOW).patch), { paymentStatus: "unpaid", fulfillmentStatus: "cancelled" });
});
const pick = p => ({ paymentStatus: p.paymentStatus, fulfillmentStatus: p.fulfillmentStatus });

test("cancelled with stockDeducted true: stockDeducted and legacyReview are left alone, counted apart", () => {
  const r = planMigration(old("cancelled", true), NOW, IDS);
  assert.equal("stockDeducted" in r.patch, false);
  assert.equal("legacyReview" in r.patch, false);
  assert.ok(r.reasons.includes("cancelled_stock_true"));
  assert.equal(r.patch.token, IDS.token);
  assert.equal(r.patch.code, IDS.code);
  assert.equal(summarizeMigration([old("cancelled", true), old("cancelled", false)], NOW).cancelledStockTrue, 1);
});

test("an old pending_payment that holds stock gets a fresh pay deadline; one that does not, gets none", () => {
  assert.equal(planMigration(old("pending_payment", true), NOW).patch.payDeadline, NOW + PAY_WINDOW_MS);
  assert.equal("payDeadline" in planMigration(old("pending_payment", false), NOW).patch, false);
  assert.equal("payDeadline" in planMigration(old("pending_payment", "missing"), NOW).patch, false);
  assert.equal("payDeadline" in planMigration(old("payment_submitted", true), NOW).patch, false);
});

test("an existing pay deadline is kept", () => {
  assert.equal("payDeadline" in planMigration(old("pending_payment", true, { payDeadline: 5 }), NOW).patch, false);
});

test("token and code: filled from the ids given, every order including cancelled and delivered", () => {
  for (const s of ["pending_payment", "cancelled", "delivered"]) {
    const r = planMigration(old(s, true), NOW, IDS);
    assert.equal(r.needToken, true);
    assert.equal(r.needCode, true);
    assert.equal(r.patch.token, IDS.token);
    assert.equal(r.patch.code, IDS.code);
  }
});

test("without ids (dry run) the patch has no token or code but says they are needed", () => {
  const r = planMigration(old("delivered", true), NOW);
  assert.equal("token" in r.patch, false);
  assert.equal("code" in r.patch, false);
  assert.equal(r.needToken && r.needCode, true);
});

test("an old orderNum is kept; an order without one gets the new code as orderNum", () => {
  assert.equal("orderNum" in planMigration(old("delivered", true), NOW, IDS).patch, false);
  const bare = old("delivered", true);
  delete bare.orderNum;
  const r = planMigration(bare, NOW, IDS);
  assert.equal(r.patch.orderNum, IDS.code);
  assert.ok(r.reasons.includes("order_num_from_code"));
});

test("the patch only adds new fields: no existing field is changed or removed", () => {
  for (const s of ["pending_payment", "payment_submitted", "confirmed", "preparing", "shipped", "delivered", "cancelled"])
    for (const sd of [true, false, "missing"]) {
      const o = old(s, sd);
      const { patch } = planMigration(o, NOW, IDS);
      for (const k of Object.keys(patch)) {
        assert.ok(NEW_FIELDS.includes(k), `${k} is not a new field`);
        assert.equal(k in o, false, `${k} would overwrite an existing field (${s} ${sd})`);
      }
      assert.equal("updatedAt" in patch, false);
      assert.equal("stockDeducted" in patch, false);
      assert.equal(patch.migratedAt, NOW);
    }
});

test("an order already moved is not touched again", () => {
  const o = old("payment_submitted", true);
  const first = planMigration(o, NOW, IDS);
  const moved = { ...o, ...first.patch };
  assert.equal(planMigration(moved, NOW + 5000, { token: "x".repeat(43), code: "N-99999" }), null);
});

test("running the plan twice gives the same result (idempotent), and a partly moved order only gets what it lacks", () => {
  const o = old("pending_payment", false);
  assert.deepEqual(planMigration(o, NOW, IDS), planMigration(o, NOW, IDS));
  const partly = { ...o, token: "k".repeat(43) };
  const r = planMigration(partly, NOW, IDS);
  assert.equal(r.needToken, false);
  assert.equal("token" in r.patch, false);
  assert.equal(r.patch.code, IDS.code);
});

test("an order the new server made (token, code, paymentStatus) is nothing to do", () => {
  assert.equal(planMigration({ ...old("pending_payment", true), token: "a".repeat(43), code: "N-12340", orderNum: "N-12340", paymentStatus: "unpaid" }, NOW), null);
  // A new-format orderNum counts as the code.
  assert.equal(planMigration({ ...old("pending_payment", true), token: "a".repeat(43), orderNum: "N-12340", paymentStatus: "unpaid" }, NOW), null);
});

test("an order with a fulfillment status but no payment status is also done, so a rerun does not stamp it again", () => {
  assert.equal(planMigration({ ...old("pending_payment", true), token: "a".repeat(43), code: "N-12340", fulfillmentStatus: "none" }, NOW), null);
});

test("malformed orders are not touched and only counted", () => {
  const cases = [
    old("pending_payment", false, { items: undefined }),
    old("pending_payment", false, { items: "puff" }),
    old("pending_payment", false, { items: [] }),
    old("on_hold", false),
    old(undefined, false),
    old("pending_payment", false, { createdAt: undefined }),
    old("pending_payment", false, { createdAt: "not a date" }),
    old("pending_payment", false, { createdAt: { foo: 1 } }),
  ];
  for (const c of cases) {
    const r = planMigration(c, NOW, IDS);
    assert.equal(r.malformed, true, JSON.stringify(c.items) + " " + c.status);
    assert.equal(r.patch, null);
  }
  assert.equal(planMigration(null, NOW).malformed, true); // does not throw
  assert.equal(summarizeMigration(cases, NOW).malformed, cases.length);
});

test("createdAt may be a Timestamp, {seconds}, Date, epoch ms or date string", () => {
  for (const createdAt of [TS, { seconds: 1766000000, nanoseconds: 0 }, { _seconds: 1766000000 }, new Date(NOW), NOW, "2026-12-01T00:00:00Z"])
    assert.notEqual(planMigration(old("delivered", true, { createdAt }), NOW).malformed, true);
});

test("summary counts statuses, flags, cancelled-true, to move, nothing to do and malformed", () => {
  const done = { ...old("delivered", true), token: "a".repeat(43), code: "N-12340", paymentStatus: "confirmed" };
  const s = summarizeMigration([
    old("pending_payment", false), old("pending_payment", true), old("payment_submitted", false), old("payment_submitted", "missing"),
    old("cancelled", true), old("cancelled", false), done, old("pending_payment", false, { items: null }),
  ], NOW);
  assert.equal(s.total, 8);
  assert.deepEqual(s.byStatus, { pending_payment: 3, payment_submitted: 2, cancelled: 2, delivered: 1 });
  assert.deepEqual(s.legacyReview, { unpaid: 1, owed: 1, unknown: 1 });
  assert.equal(s.cancelledStockTrue, 1);
  assert.equal(s.toMigrate, 6);
  assert.equal(s.nothingToDo, 1);
  assert.equal(s.malformed, 1);
  assert.equal(s.payDeadline, 1);
  assert.equal(s.newCodes, 6);
  assert.equal(s.orderNumFromCode, 0);
});

test("dry run prints no name, address, phone or email", () => {
  const orders = [old("pending_payment", false), old("cancelled", true), old("delivered", "missing", { items: null })];
  const text = dryRunText(summarizeMigration(orders, NOW));
  for (const secret of ["JANE", "TESTER", "FAKE LANE", "555-0199", "7145550199", "example.test", "jane", "NM-ABC123", "@"])
    assert.equal(text.includes(secret), false, `dry run output contains ${secret}`);
  assert.match(text, /to migrate/);
});

// ---------- the command line refuses unsafe runs before it connects anywhere ----------
const SCRIPT = fileURLToPath(new URL("../scripts/migrate-phase1.mjs", import.meta.url));
const run = (args, env) => spawnSync(process.execPath, [SCRIPT, ...args], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8", timeout: 20000 });

test("refuses to run with neither the emulator nor a key path", () => {
  const r = run([], {});
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /FIRESTORE_EMULATOR_HOST|GOOGLE_APPLICATION_CREDENTIALS/);
});

test("refuses --apply on the real project without --project novo-market-us --yes-i-took-a-backup", () => {
  const env = { GOOGLE_APPLICATION_CREDENTIALS: "/nonexistent/key.json" };
  for (const args of [["--apply"], ["--apply", "--project", "novo-market-us"], ["--apply", "--yes-i-took-a-backup"], ["--apply", "--project", "other", "--yes-i-took-a-backup"]]) {
    const r = run(args, env);
    assert.notEqual(r.status, 0, args.join(" "));
    assert.match(r.stderr, /refus/i, args.join(" "));
    assert.equal(r.stdout.includes("/nonexistent"), false);
  }
});

test("refuses an emulator project that is not a demo- project, and unknown flags", () => {
  const r = run([], { FIRESTORE_EMULATOR_HOST: "127.0.0.1:1", GCLOUD_PROJECT: "novo-market-us" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /demo-/);
  const u = run(["--aply"], { FIRESTORE_EMULATOR_HOST: "127.0.0.1:1" });
  assert.notEqual(u.status, 0);
  assert.match(u.stderr, /unknown/i);
});
