// Product change history through /api/admin against the emulators: productSave, productHistory, productRevert.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getDb, getAdminAuth } from "../../server/firebaseAdmin.js";
import { createAdminHandler } from "../../api/admin.js";
import { requireEmulators, db, clearFirestore, seedProduct, countDocs, idTokenFor } from "./helpers.js";

const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "history-admin@example.test";
const USER_EMAIL = "history-user@example.test";
const T0 = 1_800_000_000_000;

let adminToken, userToken;
const handler = createAdminHandler({ getDb, getAuth: getAdminAuth });
const call = (h, body, token, now) => h({ body, headers: token ? { authorization: `Bearer ${token}` } : {}, ip: "198.51.100.40", now });
let clock = T0; // every call is one second later, so "newest first" is decided
const admin = (body, token = adminToken) => call(handler, body, token, (clock += 1000));

const productDoc = async id => (await db().doc(`products/${id}`).get()).data();
const history = async (body = {}) => (await admin({ action: "productHistory", ...body })).body.changes;
const save = (productId, patch) => admin({ action: "productSave", productId, patch });
const revert = changeId => admin({ action: "productRevert", changeId });

before(async () => {
  requireEmulators();
  const auth = getAdminAuth();
  for (const email of [ADMIN_EMAIL, USER_EMAIL]) {
    try { await auth.deleteUser((await auth.getUserByEmail(email)).uid); } catch { /* not there yet */ }
  }
  const a = await auth.createUser({ email: ADMIN_EMAIL, password: PASSWORD });
  await auth.setCustomUserClaims(a.uid, { admin: true });
  await auth.createUser({ email: USER_EMAIL, password: PASSWORD });
  adminToken = await idTokenFor(ADMIN_EMAIL, PASSWORD);
  userToken = await idTokenFor(USER_EMAIL, PASSWORD);
});
const PUFF = { nameKo: "퍼프", nameEn: "Puff", price: 20, salePrice: 0, sale: false, active: true, stock: 50, tiered: [], order: 3 };
beforeEach(async () => {
  await clearFirestore();
  await seedProduct("puff", PUFF);
  await seedProduct("bowl", { price: 4.5, stock: 0, variants: [{ label: "beef", price: 4.5, stock: 30 }, { label: "veg", price: 4.5, stock: 10 }] });
});

test("the three actions need the admin: no token 401, plain user 403, and nothing changes", async () => {
  for (const body of [{ action: "productSave", productId: "puff", patch: { price: 1 } }, { action: "productHistory" }, { action: "productRevert", changeId: "x" }]) {
    assert.deepEqual(await admin(body, null), { status: 401, body: { error: "unauthorized" } }, body.action);
    assert.deepEqual(await admin(body, userToken), { status: 403, body: { error: "forbidden" } }, body.action);
  }
  assert.deepEqual(await productDoc("puff"), PUFF);
  assert.equal(await countDocs("productChanges"), 0);
});

test("productSave: writes and records only what changed; no admin information on the product", async () => {
  const r = await save("puff", { price: 22, nameKo: "퍼프", nameEn: "Puff", sale: false, stock: 1, descKo: "바삭" });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(typeof r.body.changeId, "string");
  assert.deepEqual(await productDoc("puff"), { ...PUFF, price: 22, descKo: "바삭" });
  assert.deepEqual(await history(), [{
    id: r.body.changeId, productId: "puff", at: clock - 1000, by: "history-admin",
    fields: { price: { before: 20, after: 22 }, descKo: { before: null, after: "바삭" } }, revertedAt: null, revertOf: null,
  }]);
});

test("productSave: no change, or only stock, leaves no record", async () => {
  assert.deepEqual(await save("puff", { price: 20, active: true, stock: 999, mixMatch: false, descKo: "" }), { status: 200, body: { changeId: null } });
  assert.deepEqual(await save("puff", { stock: 999 }), { status: 200, body: { changeId: null } });
  assert.deepEqual(await productDoc("puff"), PUFF);
  assert.equal(await countDocs("productChanges"), 0);
});

test("productSave: option stock stays what it is now, whatever the form held", async () => {
  await admin({ action: "stock", productId: "bowl", variant: "beef", delta: -4 });
  const r = await save("bowl", { variants: [{ label: "beef", price: 5, stock: 30 }, { label: "veg", price: 4.5, stock: 10 }] });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual((await productDoc("bowl")).variants, [{ label: "beef", price: 5, stock: 26 }, { label: "veg", price: 4.5, stock: 10 }]);
  const [c] = await history({ productId: "bowl" });
  assert.doesNotMatch(JSON.stringify(c.fields), /stock/);
});

test("productSave: bad input is 400 and writes nothing; a missing product is 404", async () => {
  assert.deepEqual(await save("puff", { price: -1, nameKo: "새 이름" }), { status: 400, body: { error: "bad_input", detail: { field: "price" } } });
  assert.deepEqual(await save("puff", { adminNote: "x" }), { status: 400, body: { error: "bad_input", detail: { field: "adminNote" } } });
  assert.equal((await admin({ action: "productSave", productId: "puff" })).status, 400);
  assert.deepEqual(await save("missing", { price: 1 }), { status: 404, body: { error: "not_found" } });
  assert.deepEqual(await save("a/b", { price: 1 }), { status: 404, body: { error: "not_found" } });
  assert.deepEqual(await productDoc("puff"), PUFF);
  assert.equal(await countDocs("productChanges"), 0);
});

test("productRevert: puts the old values back, records the take-back and marks the old record", async () => {
  const { body: { changeId } } = await save("puff", { price: 22, active: false, descKo: "바삭" });
  assert.deepEqual(await revert(changeId), { status: 200, body: {} });
  assert.deepEqual(await productDoc("puff"), PUFF); // descKo did not exist, so it is gone again
  const [back, original] = await history({ productId: "puff" });
  assert.equal(original.id, changeId);
  assert.equal(original.revertedAt, back.at);
  assert.equal(back.revertOf, changeId);
  assert.equal(back.revertedAt, null);
  assert.deepEqual(back.fields, { price: { before: 22, after: 20 }, active: { before: false, after: true }, descKo: { before: "바삭", after: null } });
  // and the take-back itself can be taken back
  assert.deepEqual(await revert(back.id), { status: 200, body: {} });
  assert.deepEqual(await productDoc("puff"), { ...PUFF, price: 22, active: false, descKo: "바삭" });
});

test("productRevert: a later change to one of the fields is 409 changed_since; other fields and stock do not matter", async () => {
  const { body: { changeId: first } } = await save("puff", { price: 22, nameKo: "새 퍼프" });
  await save("puff", { price: 25 });
  assert.deepEqual(await revert(first), { status: 409, body: { error: "changed_since", detail: { fields: ["price"] } } });
  const doc = await productDoc("puff");
  assert.deepEqual([doc.price, doc.nameKo], [25, "새 퍼프"]);
  assert.equal(await countDocs("productChanges"), 2);
  assert.equal((await history()).find(c => c.id === first).revertedAt, null);

  const { body: { changeId: second } } = await save("puff", { salePrice: 18, sale: true });
  await save("puff", { descEn: "crisp" });
  await admin({ action: "stock", productId: "puff", delta: -5 });
  assert.equal((await revert(second)).status, 200);
  assert.equal((await productDoc("puff")).stock, 45);
});

test("productRevert: a change already taken back is refused; an unknown one is 404", async () => {
  const { body: { changeId } } = await save("puff", { price: 22 });
  assert.equal((await revert(changeId)).status, 200);
  await save("puff", { price: 22 }); // the value matches again, still refused
  assert.deepEqual(await revert(changeId), { status: 409, body: { error: "already_reverted" } });
  assert.equal((await productDoc("puff")).price, 22);
  for (const id of ["missing", "a/b", undefined]) assert.deepEqual(await revert(id), { status: 404, body: { error: "not_found" } });
});

test("productRevert: two at once take the change back once", async () => {
  const { body: { changeId } } = await save("puff", { price: 22 });
  const out = await Promise.all([revert(changeId), revert(changeId)]);
  assert.deepEqual(out.map(r => r.status).sort(), [200, 409]);
  assert.equal((await productDoc("puff")).price, 20);
  assert.equal(await countDocs("productChanges"), 2);
});

test("productRevert: options come back with today's stock; a deleted product is 404", async () => {
  const { body: { changeId } } = await save("bowl", { variants: [{ label: "beef", price: 6 }, { label: "veg", price: 4.5 }] });
  await admin({ action: "stock", productId: "bowl", variant: "beef", delta: -7 });
  assert.equal((await revert(changeId)).status, 200);
  assert.deepEqual((await productDoc("bowl")).variants, [{ label: "beef", price: 4.5, stock: 23 }, { label: "veg", price: 4.5, stock: 10 }]);
  const { body: { changeId: other } } = await save("puff", { price: 30 });
  await db().doc("products/puff").delete();
  assert.deepEqual(await revert(other), { status: 404, body: { error: "not_found" } });
});

// The record write is made too large for Firestore, so the real commit is refused.
const brokenRecords = () => {
  const real = getDb();
  const runTransaction = fn => real.runTransaction(tx => fn({
    get: ref => tx.get(ref),
    update: (ref, data) => tx.update(ref, data),
    set: (ref, data) => tx.set(ref, ref.parent.id === "productChanges" ? { ...data, tooBig: "x".repeat(1_100_000) } : data),
  }));
  const broken = createAdminHandler({
    getAuth: getAdminAuth,
    getDb: () => ({ runTransaction, doc: p => real.doc(p), collection: p => real.collection(p) }),
  });
  return body => call(broken, body, adminToken, (clock += 1000));
};

test("one transaction: when the record cannot be written, the product does not change (save and revert)", async () => {
  await assert.rejects(brokenRecords()({ action: "productSave", productId: "puff", patch: { price: 99 } }));
  assert.deepEqual(await productDoc("puff"), PUFF);
  assert.equal(await countDocs("productChanges"), 0);

  const { body: { changeId } } = await save("puff", { price: 22 });
  await assert.rejects(brokenRecords()({ action: "productRevert", changeId }));
  assert.equal((await productDoc("puff")).price, 22);
  assert.equal((await history())[0].revertedAt, null);
  assert.equal(await countDocs("productChanges"), 1);
});

test("productHistory: newest first, one product or all, limit 30 by default and 100 at most", async () => {
  for (let i = 1; i <= 33; i++) await save("puff", { price: 20 + i });
  await save("bowl", { price: 5 });
  const all = await history();
  assert.equal(all.length, 30);
  assert.equal(all[0].productId, "bowl");
  assert.deepEqual(all.map(c => c.at), [...all.map(c => c.at)].sort((a, b) => b - a));
  assert.deepEqual((await history({ productId: "puff", limit: 2 })).map(c => c.fields.price.after), [53, 52]);
  assert.equal((await history({ limit: 500 })).length, 34);
  assert.equal((await history({ productId: "bowl" })).length, 1);
  assert.deepEqual(await history({ productId: "none" }), []);
  for (const bad of [{ limit: 0 }, { limit: "5" }, { limit: 1.5 }, { productId: "a/b" }, { productId: 4 }])
    assert.equal((await admin({ action: "productHistory", ...bad })).status, 400, JSON.stringify(bad));
});

test("productHistory: past the limit, still the newest by time, for all and for one product", async () => {
  // 40 puff and 5 bowl records, saved in an order that is not their time order
  const times = Array.from({ length: 45 }, (_, i) => T0 + 5_000_000 + ((i * 17) % 45) * 1000);
  for (let i = 0; i < 45; i++) {
    const [productId, patch] = i % 9 === 0 ? ["bowl", { price: 5 + i }] : ["puff", { price: 100 + i }];
    assert.equal((await call(handler, { action: "productSave", productId, patch }, adminToken, times[i])).status, 200);
  }
  const newest = list => [...list].sort((a, b) => b - a);
  const puff = newest(times.filter((_, i) => i % 9 !== 0));
  assert.deepEqual((await history()).map(c => c.at), newest(times).slice(0, 30));
  assert.deepEqual((await history({ limit: 100 })).map(c => c.at), newest(times));
  assert.deepEqual((await history({ productId: "puff" })).map(c => c.at), puff.slice(0, 30));
  assert.deepEqual((await history({ productId: "puff", limit: 3 })).map(c => c.at), puff.slice(0, 3));
  assert.equal((await history({ productId: "bowl" })).length, 5);
});

test("productHistory: the order comes from the record's time, not from its id", async () => {
  for (const [id, ms] of [["a-old", T0 + 1000], ["b-new", T0 + 3000], ["c-mid", T0 + 2000]])
    await db().doc(`productChanges/${id}`).set({ productId: "puff", at: new Date(ms), by: "x", fields: {}, absent: [], revertedAt: null, revertOf: null });
  for (const body of [{}, { productId: "puff" }])
    assert.deepEqual((await history(body)).map(c => c.id), ["b-new", "c-mid", "a-old"], JSON.stringify(body));
});
