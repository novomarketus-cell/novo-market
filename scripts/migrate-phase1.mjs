// Phase 1 migration: gives every old order the fields the server expects (token, short code, paymentStatus /
// fulfillmentStatus, legacyReview, payDeadline, migratedAt). Adds fields only; never changes or removes one.
//
// Usage:
//   node scripts/migrate-phase1.mjs                 dry run: reads, prints counts only, writes nothing
//   node scripts/migrate-phase1.mjs --apply         emulator: writes
//   node scripts/migrate-phase1.mjs --apply --project novo-market-us --yes-i-took-a-backup
//                                                   real project: writes (take a fresh backup first)
// Needs FIRESTORE_EMULATOR_HOST (emulator, demo- project) or GOOGLE_APPLICATION_CREDENTIALS (path to a service
// account key kept outside the repo). Never prints names, contacts, document ids, tokens or codes.
import { fileURLToPath } from "node:url";
import { randomInt as cryptoRandomInt } from "node:crypto";
import { splitStatus, legacyReviewOf, eventOf, PAY_WINDOW_MS } from "../server/lifecycle.js";
import { makeCode, randomBody, isValidCode } from "../server/orderCode.js";
import { newToken } from "../server/store.js";

const ACTIVE = ["pending_payment", "payment_submitted", "confirmed", "preparing"];
const KNOWN = [...ACTIVE, "shipped", "delivered", "cancelled"];
export const NEW_FIELDS = ["token", "code", "orderNum", "paymentStatus", "fulfillmentStatus", "legacyReview", "payDeadline", "migratedAt"];
const REAL_PROJECT = "novo-market-us";
const BACKUP_FLAG = "--yes-i-took-a-backup";

const has = (o, k) => o[k] !== undefined && o[k] !== null && o[k] !== "";
// createdAt as the old pages wrote it (a Firestore Timestamp) or any other readable time.
const readableTime = t => {
  if (t == null) return false;
  if (typeof t === "number") return Number.isFinite(t);
  if (t instanceof Date) return !Number.isNaN(t.getTime());
  if (typeof t === "string") return !Number.isNaN(Date.parse(t));
  if (typeof t.toMillis === "function") return true;
  return typeof (t.seconds ?? t._seconds) === "number";
};
const shapeIssues = o => {
  const r = [];
  if (!Array.isArray(o.items) || o.items.length === 0) r.push("bad_items");
  if (!KNOWN.includes(o.status)) r.push("bad_status");
  if (!readableTime(o.createdAt)) r.push("bad_created_at");
  return r;
};

// Pure. order: the stored order's data; now: epoch ms; ids: { token, code } chosen by the caller (omit for a dry run).
// Returns null when there is nothing to do, { malformed: true, patch: null, reasons } for an order of an unexpected
// shape (left alone), or { patch, reasons, needToken, needCode }. Times in the patch are epoch ms.
export const planMigration = (order, now, ids = {}) => {
  if (!order || typeof order !== "object") return { malformed: true, patch: null, reasons: ["not_an_object"] };
  const hasCode = (typeof order.code === "string" && order.code !== "") || isValidCode(order.orderNum);
  if (has(order, "token") && hasCode && (has(order, "paymentStatus") || has(order, "fulfillmentStatus"))) return null;
  const issues = shapeIssues(order);
  if (issues.length) return { malformed: true, patch: null, reasons: issues };

  const patch = {};
  const reasons = [];
  const needToken = !has(order, "token");
  const needCode = !hasCode;
  if (needToken) {
    reasons.push("new_token");
    if (ids.token) patch.token = ids.token;
  }
  if (needCode) {
    reasons.push("new_code");
    if (ids.code) patch.code = ids.code;
    if (!has(order, "orderNum")) {
      reasons.push("order_num_from_code");
      if (ids.code) patch.orderNum = ids.code;
    }
  }
  if (!has(order, "paymentStatus") && !has(order, "fulfillmentStatus")) Object.assign(patch, splitStatus(order.status, undefined));
  if (!("legacyReview" in order)) {
    const review = legacyReviewOf(order);
    if (review) {
      patch.legacyReview = review;
      reasons.push("review_" + review);
    }
  }
  if (order.status === "cancelled" && order.stockDeducted === true) reasons.push("cancelled_stock_true");
  if (order.status === "pending_payment" && order.stockDeducted === true && !has(order, "payDeadline")) {
    patch.payDeadline = now + PAY_WINDOW_MS;
    reasons.push("pay_deadline");
  }
  patch.migratedAt = now;
  return { patch, reasons, needToken, needCode };
};

// The history row written with each migrated order (no personal data).
export const migrationEvent = (order, now) => eventOf(now, "script", "migrated", order.status, order.status, {});

// Pure: numbers only, never a name, contact, id, token or code.
export const summarizeMigration = (orders, now) => {
  const s = { total: 0, byStatus: {}, legacyReview: { unpaid: 0, owed: 0, unknown: 0 }, cancelledStockTrue: 0, toMigrate: 0, nothingToDo: 0, malformed: 0, malformedBy: {}, payDeadline: 0, newTokens: 0, newCodes: 0, orderNumFromCode: 0 };
  for (const o of orders) {
    s.total += 1;
    const st = o && KNOWN.includes(o.status) ? o.status : "other";
    s.byStatus[st] = (s.byStatus[st] || 0) + 1;
    if (o && o.status === "cancelled" && o.stockDeducted === true) s.cancelledStockTrue += 1;
    const r = planMigration(o, now);
    if (r === null) { s.nothingToDo += 1; continue; }
    if (r.malformed) {
      s.malformed += 1;
      for (const k of r.reasons) s.malformedBy[k] = (s.malformedBy[k] || 0) + 1;
      continue;
    }
    s.toMigrate += 1;
    if (r.patch.legacyReview) s.legacyReview[r.patch.legacyReview] += 1;
    if ("payDeadline" in r.patch) s.payDeadline += 1;
    if (r.needToken) s.newTokens += 1;
    if (r.needCode) s.newCodes += 1;
    if (r.reasons.includes("order_num_from_code")) s.orderNumFromCode += 1;
  }
  return s;
};

export const dryRunText = s => {
  const out = [`total orders: ${s.total}`, "", "by status:"];
  for (const [k, v] of Object.entries(s.byStatus)) out.push(`  ${k.padEnd(18)} ${v}`);
  out.push(
    "", "legacyReview to add:",
    `  unpaid  ${s.legacyReview.unpaid}`, `  owed    ${s.legacyReview.owed}`, `  unknown ${s.legacyReview.unknown}`,
    "", `cancelled but stockDeducted=true (left as is): ${s.cancelledStockTrue}`,
    "", `to migrate: ${s.toMigrate}`,
    `  new token: ${s.newTokens}`, `  new code: ${s.newCodes}`, `  orderNum filled with the new code (had none): ${s.orderNumFromCode}`,
    `  payDeadline set (unpaid, stock held): ${s.payDeadline}`,
    `nothing to do (already migrated): ${s.nothingToDo}`,
    `malformed (left alone): ${s.malformed}`,
  );
  for (const [k, v] of Object.entries(s.malformedBy)) out.push(`  ${k}: ${v}`);
  return out.join("\n");
};

// ---------- command line ----------

// Checks the flags and environment before anything connects. Returns the run settings or throws a refusal.
export const settingsFrom = (argv, env) => {
  const flags = { apply: false, project: null, backup: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") flags.apply = true;
    else if (a === BACKUP_FLAG) flags.backup = true;
    else if (a === "--project") flags.project = argv[++i] ?? "";
    else throw new Error(`Refused: unknown flag ${JSON.stringify(a).slice(0, 40)}.`);
  }
  if (env.FIRESTORE_EMULATOR_HOST) {
    const projectId = env.GCLOUD_PROJECT || "demo-novo";
    if (!projectId.startsWith("demo-")) throw new Error("Refused: with the emulator the project must be a demo- project (GCLOUD_PROJECT).");
    return { ...flags, emulator: true, projectId };
  }
  if (!env.GOOGLE_APPLICATION_CREDENTIALS)
    throw new Error("Refused: set FIRESTORE_EMULATOR_HOST (emulator) or GOOGLE_APPLICATION_CREDENTIALS (path to a service account key outside the repo).");
  if (flags.apply && (flags.project !== REAL_PROJECT || !flags.backup))
    throw new Error(`Refused: --apply on the real project needs --project ${REAL_PROJECT} ${BACKUP_FLAG} (take a fresh backup first).`);
  return { ...flags, emulator: false, projectId: flags.project || undefined };
};

// A free short code inside the transaction: five tries with a 4-digit body, then five with 5 digits (as the server does).
const pickCode = async (tx, db) => {
  for (const len of [4, 5]) {
    const candidates = [...new Set(Array.from({ length: 5 }, () => makeCode(randomBody(len, cryptoRandomInt))))];
    const snaps = await tx.getAll(...candidates.map(c => db.doc(`orderCodes/${c}`)));
    const free = snaps.find(s => !s.exists);
    if (free) return free.id;
  }
  return null;
};

// One order, one transaction: read it again, plan again, reserve the code, update the order, add the event.
const migrateOne = async (db, ref, now, Timestamp) =>
  db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "gone";
    const order = snap.data();
    const first = planMigration(order, now);
    if (first === null) return "nothingToDo";
    if (first.malformed) return "malformed";
    const code = first.needCode ? await pickCode(tx, db) : null;
    if (first.needCode && !code) return "noFreeCode";
    const { patch } = planMigration(order, now, { token: first.needToken ? newToken() : undefined, code: code || undefined });
    const write = { ...patch, migratedAt: Timestamp.fromMillis(patch.migratedAt) };
    if (typeof patch.payDeadline === "number") write.payDeadline = Timestamp.fromMillis(patch.payDeadline);
    tx.update(ref, write);
    if (code) tx.set(db.doc(`orderCodes/${code}`), { orderId: ref.id });
    const ev = migrationEvent(order, now);
    tx.set(ref.collection("events").doc(), { ...ev, at: Timestamp.fromMillis(ev.at) });
    return "migrated";
  });

async function main() {
  const cfg = settingsFrom(process.argv.slice(2), process.env);
  const { initializeApp } = await import("firebase-admin/app");
  const { getFirestore, Timestamp } = await import("firebase-admin/firestore");
  console.log(`target: ${cfg.emulator ? `emulator (${cfg.projectId})` : "real project"}; mode: ${cfg.apply ? "APPLY" : "dry run"}`);
  initializeApp(cfg.projectId ? { projectId: cfg.projectId } : undefined);
  const db = getFirestore();
  const now = Date.now();
  if (!cfg.apply) {
    const snap = await db.collection("orders").get();
    console.log(dryRunText(summarizeMigration(snap.docs.map(d => d.data()), now)));
    console.log("\nnothing written (dry run).");
    return;
  }
  const refs = (await db.collection("orders").select().get()).docs.map(d => d.ref);
  const counts = { migrated: 0, nothingToDo: 0, malformed: 0, gone: 0, noFreeCode: 0, failed: 0 };
  const failedBy = {};
  for (const ref of refs) {
    try {
      counts[await migrateOne(db, ref, now, Timestamp)] += 1;
    } catch (e) {
      counts.failed += 1;
      const k = typeof e?.code === "string" || typeof e?.code === "number" ? String(e.code) : "error";
      failedBy[k] = (failedBy[k] || 0) + 1;
    }
  }
  console.log([
    `orders read: ${refs.length}`, `migrated: ${counts.migrated}`, `nothing to do: ${counts.nothingToDo}`,
    `malformed (left alone): ${counts.malformed}`, `gone before migration: ${counts.gone}`,
    `no free code: ${counts.noFreeCode}`, `failed: ${counts.failed}`,
    ...Object.entries(failedBy).map(([k, v]) => `  failed with ${k}: ${v}`),
  ].join("\n"));
  if (counts.failed || counts.noFreeCode) process.exitCode = 2;
}

// Run the CLI only when this file is the entry script, not when a test imports it.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
