// Phase 1 Firestore rules. Orders, their events and the stock log are written only by the server
// (/api/order, /api/admin through firebase-admin, which these rules do not apply to); the browser only reads.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  setLogLevel, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  collection, collectionGroup, query, orderBy, Timestamp,
} from "firebase/firestore";

setLogLevel("error");

// Own project id: `npm run test:rules` runs the rule files in parallel and phase0 clears "demo-novo".
const PROJECT = "demo-novo-phase1";
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
});

after(async () => {
  await env.cleanup();
});

// Who is asking. Only a token claim admin === true (the boolean) is an admin.
const ROLES = {
  anon: () => env.unauthenticatedContext(),
  "signed-in non-admin": () => env.authenticatedContext("u1"),
  admin: () => env.authenticatedContext("a1", { admin: true }),
  'claim admin: "true"': () => env.authenticatedContext("s1", { admin: "true" }),
  "claim admin: 1": () => env.authenticatedContext("s2", { admin: 1 }),
  "claim admin: false": () => env.authenticatedContext("s3", { admin: false }),
};
const ADMIN = "admin";

const at = Timestamp.fromMillis(Date.UTC(2026, 11, 19));
const SEED = {
  "orders/o1": { status: "pending_payment", total: 20 },
  "orders/o1/events/e1": { at, type: "created", by: "customer" },
  "stockLog/l1": { at, productId: "p1", delta: -1, orderId: "o1" },
};

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const [path, data] of Object.entries(SEED)) await setDoc(doc(ctx.firestore(), path), data);
  });
}

// The five client operations on one existing document `path` of collection `coll`.
const OPS = {
  get: (db, { path }) => getDoc(doc(db, path)),
  list: (db, { coll }) => getDocs(collection(db, coll)),
  create: (db, { coll }) => setDoc(doc(db, `${coll}/new1`), { x: 1 }),
  update: (db, { path }) => updateDoc(doc(db, path), { x: 2 }),
  delete: (db, { path }) => deleteDoc(doc(db, path)),
};

// Runs every operation and returns the ones whose outcome differs from `allowed` (op -> true/false).
async function mismatches(db, target, allowed) {
  const wrong = [];
  for (const [op, run] of Object.entries(OPS)) {
    let ok = true;
    try { await run(db, target); } catch (e) {
      if (e?.code !== "permission-denied") throw e;
      ok = false;
    }
    if (ok !== allowed[op]) wrong.push(`${op}: ${ok ? "allowed" : "refused"}, expected ${allowed[op] ? "allowed" : "refused"}`);
  }
  return wrong;
}

const NONE = { get: false, list: false, create: false, update: false, delete: false };
const READ_ONLY = { get: true, list: true, create: false, update: false, delete: false };

// Server-written collections the admin page reads: admin reads, nobody writes.
const ADMIN_READ_ONLY = {
  "orders/{id}/events": { path: "orders/o1/events/e1", coll: "orders/o1/events" },
  stockLog: { path: "stockLog/l1", coll: "stockLog" },
};

for (const [name, target] of Object.entries(ADMIN_READ_ONLY)) {
  for (const [role, ctx] of Object.entries(ROLES)) {
    const allowed = role === ADMIN ? READ_ONLY : NONE;
    test(`${name}: ${role} ${role === ADMIN ? "reads only" : "is refused everything"}`, async () => {
      await seed();
      assert.deepEqual(await mismatches(ctx().firestore(), target, allowed), []);
    });
  }
}

test("orders/{id}/events: admin page query (orderBy at desc) works for admin, not for anon", async () => {
  await seed();
  const q = (db) => getDocs(query(collection(db, "orders/o1/events"), orderBy("at", "desc")));
  await assertSucceeds(q(ROLES[ADMIN]().firestore()));
  await assertFails(q(ROLES.anon().firestore()));
});

test("events across all orders (collection group) stay closed, even for admin", async () => {
  await seed();
  await assertFails(getDocs(collectionGroup(ROLES[ADMIN]().firestore(), "events")));
  await assertFails(getDocs(collectionGroup(ROLES.anon().firestore(), "events")));
});
