// Read-only count of the `orders` collection: how many active orders have stockDeducted true / false / missing.
// Usage: node scripts/orders-report.mjs
// Needs GOOGLE_APPLICATION_CREDENTIALS (service account key path kept outside the repo)
// or FIRESTORE_EMULATOR_HOST (local emulator). Never writes, never prints names, contacts or document ids.
import { fileURLToPath } from "node:url";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const ACTIVE = ["pending_payment", "payment_submitted", "confirmed", "preparing"];
const KNOWN = [...ACTIVE, "shipped", "delivered", "cancelled"];
const flag = o => (o.stockDeducted === true ? "true" : o.stockDeducted === false ? "false" : "missing");
const bump = (obj, k, n = 1) => { obj[k] = (obj[k] || 0) + n; };

// Pure: takes plain order objects, returns numbers only (no personal data, no document ids).
export function summarizeOrders(orders, now = new Date()) {
  void now;
  const s = {
    schemaVersion: 1, total: 0, byStatus: {}, active: { true: 0, false: 0, missing: 0 }, activeByStatus: {},
    inactiveStockTrue: 0, held: [], shapeIssues: {},
  };
  const held = {};
  for (const o of orders) {
    s.total++;
    const status = typeof o?.status === "string" ? o.status : null;
    const bucket = status && KNOWN.includes(status) ? status : "other";
    bump(s.byStatus, bucket);
    const issues = makeMarker();
    const items = Array.isArray(o?.items) ? o.items : null;
    if (!items || items.length === 0) issues.mark("noItems");
    if (!status) issues.mark("noStatus");
    if (o?.createdAt == null) issues.mark("noCreatedAt");
    for (const it of items || []) if (typeof it?.qty !== "number" || !Number.isFinite(it.qty)) issues.mark("badQty");
    for (const k of issues.keys()) bump(s.shapeIssues, k);
    const f = flag(o || {});
    if (ACTIVE.includes(bucket)) {
      s.activeByStatus[bucket] ||= { true: 0, false: 0, missing: 0 };
      s.activeByStatus[bucket][f]++;
      s.active[f]++;
      if (f === "true")
        for (const it of items || []) {
          if (typeof it?.qty !== "number" || !Number.isFinite(it.qty)) continue;
          const variant = typeof it.variant === "string" && it.variant ? it.variant : null;
          const key = JSON.stringify([it.id ?? it.productId ?? null, variant]);
          held[key] = (held[key] || 0) + it.qty;
        }
    }
    if (bucket === "cancelled" && f === "true") s.inactiveStockTrue++;
  }
  s.held = Object.entries(held).map(([k, qty]) => { const [productId, variant] = JSON.parse(k); return { productId, variant, qty }; });
  return s;
}

// Tiny once-per-kind marker (an order with several bad lines counts once per kind).
function makeMarker() {
  const seen = {};
  return { mark: k => { seen[k] = true; }, keys: () => Object.keys(seen) };
}

function table(s) {
  const out = [];
  out.push(`total orders: ${s.total}`, "", "by status:");
  for (const [k, v] of Object.entries(s.byStatus)) out.push(`  ${k.padEnd(18)} ${v}`);
  out.push("", "active orders by stockDeducted:", `  ${"status".padEnd(18)} true  false  missing`);
  for (const [k, v] of Object.entries(s.activeByStatus)) out.push(`  ${k.padEnd(18)} ${String(v.true).padEnd(5)} ${String(v.false).padEnd(6)} ${v.missing}`);
  out.push(`  ${"ALL ACTIVE".padEnd(18)} ${String(s.active.true).padEnd(5)} ${String(s.active.false).padEnd(6)} ${s.active.missing}`);
  out.push("", `cancelled but stockDeducted=true: ${s.inactiveStockTrue}`, "", "held quantity (active, stockDeducted=true):");
  if (!s.held.length) out.push("  (none)");
  for (const h of s.held) out.push(`  ${h.productId}${h.variant ? ` / ${h.variant}` : ""}: ${h.qty}`);
  out.push("", "shape issues:");
  const si = Object.entries(s.shapeIssues);
  if (!si.length) out.push("  (none)");
  for (const [k, v] of si) out.push(`  ${k}: ${v}`);
  return out.join("\n");
}

async function main() {
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulator && !process.env.GOOGLE_APPLICATION_CREDENTIALS)
    throw new Error("Set GOOGLE_APPLICATION_CREDENTIALS (service account key path) or FIRESTORE_EMULATOR_HOST (emulator) first.");
  console.log(`target: ${emulator ? "emulator" : "real project"}`);
  initializeApp(emulator ? { projectId: process.env.GCLOUD_PROJECT || "demo-novo" } : undefined);
  const snap = await getFirestore().collection("orders").get();
  console.log(table(summarizeOrders(snap.docs.map(d => d.data()), new Date())));
}

// Run the CLI only when this file is the entry script, not when a test imports it.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
