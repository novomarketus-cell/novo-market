// Phase 1 Firestore rules. Orders, their events and the stock log are written only by the server
// (/api/order, /api/admin through firebase-admin, which these rules do not apply to); the browser only reads.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  setLogLevel, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  collection, collectionGroup, query, orderBy, where, limit, addDoc, runTransaction, Timestamp,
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
  "orders/o1/files/f1": { kind: "receipt", createdAt: at, sentAt: at },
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

// The kept PDFs of an order: only the server reads them (the admin page asks /api/admin).
for (const [role, ctx] of Object.entries(ROLES)) {
  test(`orders/{id}/files: ${role} is refused everything`, async () => {
    await seed();
    const db = ctx().firestore();
    assert.deepEqual(await mismatches(db, { path: "orders/o1/files/f1", coll: "orders/o1/files" }, NONE), []);
    await assertFails(getDocs(collectionGroup(db, "files")));
  });
}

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

// ---- R5 lock: the whole table. Collections x roles x {get, list, create, update, delete}. ----
const ALL = { get: true, list: true, create: true, update: true, delete: true };
const V3 = [
  { label: "A", price: 9, stock: 3 },
  { label: "B", price: 9, stock: 4 },
];
const LOCK_SEED = {
  "products/p1": { nameKo: "국수", price: 9, stock: 5, variants: V3 },
  "products/p7": { nameKo: "재고없음", price: 9 },
  "categories/noodle": { name: "noodle" },
  "promos/SAVE10": { code: "SAVE10", percent: 10 },
  "orderCodes/ABC234": { orderId: "o1" },
  "orderRequests/r1": { orderId: "o1", createdAt: at, expireAt: at },
  "rateLimits/k1": { count: 1, windowStart: at },
  "secrets/x": { a: 1 },
  "settings/site": { open: false },
};

async function seedLock() {
  await seed();
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const [path, data] of Object.entries(LOCK_SEED)) await setDoc(doc(ctx.firestore(), path), data);
  });
}

// [collection, existing doc, what admin may do, what everyone else may do]
const TABLE = [
  ["orders", "orders/o1", READ_ONLY, NONE],
  // Server-only (firebase-admin bypasses rules): closed to every browser, admin included.
  ["orderCodes", "orderCodes/ABC234", NONE, NONE],
  ["orderRequests", "orderRequests/r1", NONE, NONE],
  ["rateLimits", "rateLimits/k1", NONE, NONE],
  // Customers check coupons through the server (checkPromo); only the admin page reads the list.
  ["promos", "promos/SAVE10", ALL, NONE],
  ["products", "products/p1", ALL, READ_ONLY],
  ["categories", "categories/noodle", ALL, READ_ONLY],
  ["secrets (unknown collection)", "secrets/x", NONE, NONE],
  // Whether the shop is open: only the server reads and writes it.
  ["settings", "settings/site", NONE, NONE],
];

for (const [name, path, adminMay, othersMay] of TABLE) {
  const coll = path.split("/")[0];
  for (const [role, ctx] of Object.entries(ROLES)) {
    const allowed = role === ADMIN ? adminMay : othersMay;
    const what = Object.entries(allowed).filter(([, v]) => v).map(([k]) => k).join(", ") || "nothing";
    test(`lock ${name}: ${role} may ${what}`, async () => {
      await seedLock();
      assert.deepEqual(await mismatches(ctx().firestore(), { path, coll }, allowed), []);
    });
  }
}

// The old browser paths that the lock closes, by name.
const NON_ADMINS = ["anon", "signed-in non-admin", 'claim admin: "true"'];
const closedPaths = {
  "places an order (addDoc orders)": (db) =>
    addDoc(collection(db, "orders"), { status: "pending_payment" }),
  "looks up orders by phone": (db) =>
    getDocs(query(collection(db, "orders"), where("phone", "==", "5550000000"))),
  "looks up an order by its token": (db) =>
    getDocs(query(collection(db, "orders"), where("token", "==", "x"), limit(1))),
  "marks an order paid": (db) => updateDoc(doc(db, "orders/o1"), { status: "payment_submitted" }),
  "changes product stock only": (db) => updateDoc(doc(db, "products/p1"), { stock: 4 }),
  "changes one flavor's stock only (whole array re-sent)": (db) =>
    updateDoc(doc(db, "products/p1"), { variants: V3.map((v, i) => (i === 0 ? { ...v, stock: 2 } : v)) }),
  "gives stock to a product that had none": (db) => updateDoc(doc(db, "products/p7"), { stock: 3 }),
  "changes stock in a transaction": (db) =>
    runTransaction(db, async (tx) => {
      const ref = doc(db, "products/p1");
      const { variants } = (await tx.get(ref)).data();
      tx.update(ref, { variants: variants.map((v, i) => (i === 0 ? { ...v, stock: v.stock - 1 } : v)) });
    }),
  "reads a coupon": (db) => getDoc(doc(db, "promos/SAVE10")),
};
for (const role of NON_ADMINS) {
  for (const [name, call] of Object.entries(closedPaths)) {
    test(`lock: ${role} ${name} (refused)`, async () => {
      await seedLock();
      await assertFails(call(ROLES[role]().firestore()));
    });
  }
}

test("lock: admin still edits products fully (price, flavors, stock)", async () => {
  await seedLock();
  const db = ROLES[ADMIN]().firestore();
  await assertSucceeds(updateDoc(doc(db, "products/p1"), { variants: V3.map((v, i) => (i === 0 ? { ...v, price: 1 } : v)) }));
  await assertSucceeds(updateDoc(doc(db, "products/p1"), { variants: [...V3, { label: "C", price: 9, stock: 1 }] }));
  await assertSucceeds(updateDoc(doc(db, "products/p1"), { stock: 4, price: 10 }));
});

test("lock: admin cannot change an order from the browser", async () => {
  await seedLock();
  await assertFails(updateDoc(doc(ROLES[ADMIN]().firestore(), "orders/o1"), { status: "confirmed" }));
});

// Bundle B (owner extras): the new fields need no rule change.
test("bundle B: admin can archive a product from the browser (archived + active:false); other roles cannot", async () => {
  await seedLock();
  await assertSucceeds(updateDoc(doc(ROLES[ADMIN]().firestore(), "products/p1"), { archived: true, active: false }));
  for (const role of Object.keys(ROLES).filter(r => r !== ADMIN))
    await assertFails(updateDoc(doc(ROLES[role]().firestore(), "products/p1"), { archived: true, active: false }));
});

test("bundle B: adminNote, notices, archived and archivedAt on an order can only be written by the server, never from a browser", async () => {
  await seedLock();
  for (const role of Object.keys(ROLES)) {
    const db = ROLES[role]().firestore();
    for (const patch of [{ adminNote: "x" }, { notices: [{ kind: "pay", method: "copy", at: 1 }] }, { archived: true, archivedAt: 1 }])
      await assertFails(updateDoc(doc(db, "orders/o1"), patch));
  }
});

test("bundle B: the deleted-orders record is closed to every browser, admin included", async () => {
  await seedLock();
  await env.withSecurityRulesDisabled(async ctx => { await setDoc(doc(ctx.firestore(), "deletedOrders/d1"), { orderNum: "NM-1", status: "cancelled", at }); });
  for (const role of Object.keys(ROLES)) {
    const db = ROLES[role]().firestore();
    await assertFails(getDoc(doc(db, "deletedOrders/d1")));
    await assertFails(setDoc(doc(db, "deletedOrders/d2"), { x: 1 }));
  }
});

// Product change history: written and read only by the server, so no rule change. The browser is refused everything.
test("product history: productChanges is closed to every browser, admin included; a product still reads publicly", async () => {
  await seedLock();
  await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), "productChanges/c1"), { productId: "p1", at, by: "owner", fields: { price: { before: 1, after: 2 } }, revertedAt: null });
  });
  for (const role of Object.keys(ROLES)) {
    const db = ROLES[role]().firestore();
    await assertFails(getDoc(doc(db, "productChanges/c1")));
    await assertFails(getDocs(collection(db, "productChanges")));
    await assertFails(getDocs(query(collection(db, "productChanges"), where("productId", "==", "p1"))));
    await assertFails(setDoc(doc(db, "productChanges/c2"), { x: 1 }));
    await assertFails(updateDoc(doc(db, "productChanges/c1"), { revertedAt: null }));
    await assertFails(deleteDoc(doc(db, "productChanges/c1")));
  }
  await assertSucceeds(getDoc(doc(ROLES.anon().firestore(), "products/p1")));
});
