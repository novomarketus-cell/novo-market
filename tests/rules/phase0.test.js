import { test, before, after } from "node:test";
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import { setLogLevel, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, runTransaction } from "firebase/firestore";
import { ref, uploadBytes, getBytes } from "firebase/storage";

setLogLevel("error");

let env, anon, user, admin;
const bytes = () => new Uint8Array([1, 2, 3]);
const fs = (ctx) => ctx.firestore();
const st = (ctx) => ctx.storage();
const V3 = [
  { label: "A", price: 9, stock: 3 },
  { label: "B", price: 9, stock: 4 },
  { label: "C", price: 9, stock: 5 },
];
const variantsN = (n) => Array.from({ length: n }, (_, i) => ({ label: `V${i}`, price: 9, stock: 10 }));
const withStock = (arr, i, stock) => arr.map((v, j) => (j === i ? { ...v, stock } : v));
const asAnon = () => fs(anon);
const asUser = () => fs(user);
const asAdmin = () => fs(admin);

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-novo",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
    storage: { rules: readFileSync("storage.rules", "utf8") },
  });
  anon = env.unauthenticatedContext();
  user = env.authenticatedContext("u1");
  admin = env.authenticatedContext("a1", { admin: true });
});

after(async () => {
  await env.cleanup();
});

// Reset data before each test so tests do not depend on each other.
async function seed() {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "products/p1"), {
      nameKo: "국수", price: 9, stock: 5, variants: [{ label: "A", price: 9, stock: 3 }],
    });
    await setDoc(doc(db, "products/p3"), { nameKo: "변형", price: 9, stock: 5, variants: V3.map((v) => ({ ...v })) });
    await setDoc(doc(db, "products/p4"), { nameKo: "단품", price: 9, stock: 5 });
    await setDoc(doc(db, "products/p5"), { nameKo: "무재고변형", price: 9, variants: [{ label: "A", price: 9 }, { label: "B", price: 9, stock: 1 }] });
    await setDoc(doc(db, "products/p6"), { nameKo: "빈변형", price: 9, stock: 5, variants: [] });
    await setDoc(doc(db, "products/p7"), { nameKo: "재고없음", price: 9 });
    await setDoc(doc(db, "products/p20"), { nameKo: "스무개", price: 9, variants: variantsN(20) });
    await setDoc(doc(db, "products/p21"), { nameKo: "스물하나", price: 9, variants: variantsN(21) });
    await setDoc(doc(db, "promos/SAVE10"), { code: "SAVE10", percent: 10 });
    await setDoc(doc(db, "categories/noodle"), { name: "noodle" });
    await setDoc(doc(db, "orders/o1"), { status: "pending_payment" });
    await uploadBytes(ref(ctx.storage(), "products/p1/0.jpg"), bytes(), { contentType: "image/jpeg" });
  });
}

const t = (name, fn) => test(name, async () => { await seed(); await fn(); });

t("anyone reads products, categories, promos", async () => {
  await assertSucceeds(getDoc(doc(asAnon(), "products/p1")));
  await assertSucceeds(getDoc(doc(asAnon(), "categories/noodle")));
  await assertSucceeds(getDoc(doc(asAnon(), "promos/SAVE10")));
});

t("anon updates stock only", async () => {
  await assertSucceeds(updateDoc(doc(asAnon(), "products/p1"), { stock: 4 }));
});

t("anon updates variants only", async () => {
  await assertSucceeds(
    updateDoc(doc(asAnon(), "products/p1"), { variants: [{ label: "A", price: 9, stock: 2 }] }),
  );
});

t("signed-in non-admin updates stock only", async () => {
  await assertSucceeds(updateDoc(doc(asUser(), "products/p1"), { stock: 4 }));
});

t("signed-in non-admin updates variants only", async () => {
  await assertSucceeds(
    updateDoc(doc(asUser(), "products/p1"), { variants: [{ label: "A", price: 9, stock: 2 }] }),
  );
});

// The four "cannot" cases, run as anon and as a signed-in non-admin.
const cannot = {
  "cannot change a price": (db) => updateDoc(doc(db, "products/p1"), { price: 1 }),
  "cannot change stock and price together": (db) =>
    updateDoc(doc(db, "products/p1"), { stock: 4, price: 1 }),
  "cannot create products": (db) => setDoc(doc(db, "products/p2"), { nameKo: "새", price: 1, stock: 1 }),
  "cannot delete products": (db) => deleteDoc(doc(db, "products/p1")),
  "cannot write promos": (db) => setDoc(doc(db, "promos/FREE"), { percent: 100 }),
  "cannot write categories": (db) => setDoc(doc(db, "categories/x"), { name: "x" }),
  "cannot delete promos": (db) => deleteDoc(doc(db, "promos/SAVE10")),
};
for (const [name, call] of Object.entries(cannot)) {
  t(`anon ${name}`, () => assertFails(call(asAnon())));
  t(`signed-in non-admin ${name} (treated as anon)`, () => assertFails(call(asUser())));
}

t("admin writes products, promos, categories", async () => {
  const db = asAdmin();
  await assertSucceeds(setDoc(doc(db, "products/p2"), { nameKo: "새", price: 1, stock: 1 }));
  await assertSucceeds(updateDoc(doc(db, "products/p1"), { price: 10 }));
  await assertSucceeds(deleteDoc(doc(db, "products/p2")));
  await assertSucceeds(setDoc(doc(db, "promos/FREE"), { percent: 100 }));
  await assertSucceeds(deleteDoc(doc(db, "promos/FREE")));
  await assertSucceeds(setDoc(doc(db, "categories/x"), { name: "x" }));
  await assertSucceeds(deleteDoc(doc(db, "categories/x")));
});

t("orders stay open in phase 0", async () => {
  const db = asAnon();
  await assertSucceeds(getDoc(doc(db, "orders/o1")));
  await assertSucceeds(addDoc(collection(db, "orders"), { status: "pending_payment" }));
  await assertSucceeds(updateDoc(doc(db, "orders/o1"), { status: "payment_submitted" }));
  await assertSucceeds(deleteDoc(doc(db, "orders/o1")));
});

t("anyone lists products, categories, promos and orders", async () => {
  for (const name of ["products", "categories", "promos", "orders"])
    await assertSucceeds(getDocs(collection(asAnon(), name)));
});

t("unknown collections are closed", async () => {
  await assertFails(getDoc(doc(asAnon(), "secrets/x")));
  await assertFails(getDoc(doc(asAdmin(), "secrets/x")));
});

t("storage: anyone reads product media", async () => {
  await assertSucceeds(getBytes(ref(st(anon), "products/p1/0.jpg")));
});

t("storage: admin uploads an image and a video", async () => {
  await assertSucceeds(
    uploadBytes(ref(st(admin), "products/p1/1.jpg"), bytes(), { contentType: "image/jpeg" }),
  );
  await assertSucceeds(
    uploadBytes(ref(st(admin), "products/p1/v.mp4"), bytes(), { contentType: "video/mp4" }),
  );
});

t("storage: admin uploads a quicktime video", async () => {
  await assertSucceeds(
    uploadBytes(ref(st(admin), "products/p1/q.mov"), bytes(), { contentType: "video/quicktime" }),
  );
});

t("storage: admin cannot upload html", async () => {
  await assertFails(
    uploadBytes(ref(st(admin), "products/p1/x.html"), bytes(), { contentType: "text/html" }),
  );
});

t("storage: anon and non-admin cannot upload", async () => {
  await assertFails(
    uploadBytes(ref(st(anon), "products/p1/2.jpg"), bytes(), { contentType: "image/jpeg" }),
  );
  await assertFails(
    uploadBytes(ref(st(user), "products/p1/2.jpg"), bytes(), { contentType: "image/jpeg" }),
  );
});

t("storage: nothing outside products/", async () => {
  await assertFails(
    uploadBytes(ref(st(admin), "other/x.jpg"), bytes(), { contentType: "image/jpeg" }),
  );
});

// Variant products: a non-admin may change stock values only.
const variantAllowed = {
  "changes one variant's stock (whole array re-sent)": (db) =>
    updateDoc(doc(db, "products/p3"), { variants: withStock(V3, 1, V3[1].stock - 1) }),
  "changes two variants' stock in one write": (db) =>
    updateDoc(doc(db, "products/p3"), { variants: withStock(withStock(V3, 0, 2), 2, 4) }),
  "gives a variant without stock a stock": (db) =>
    updateDoc(doc(db, "products/p5"), { variants: [{ label: "A", price: 9, stock: 7 }, { label: "B", price: 9, stock: 1 }] }),
  "changes stock at index 19 of 20 variants": (db) =>
    updateDoc(doc(db, "products/p20"), { variants: withStock(variantsN(20), 19, 9) }),
};
const variantRefused = {
  "changes a variant's price": (db) =>
    updateDoc(doc(db, "products/p3"), { variants: V3.map((v, i) => (i === 0 ? { ...v, price: 1 } : v)) }),
  "changes a variant's label": (db) =>
    updateDoc(doc(db, "products/p3"), { variants: V3.map((v, i) => (i === 0 ? { ...v, label: "Z" } : v)) }),
  "adds a field to a variant": (db) =>
    updateDoc(doc(db, "products/p3"), { variants: V3.map((v, i) => (i === 0 ? { ...v, salePrice: 1 } : v)) }),
  "adds a variant": (db) =>
    updateDoc(doc(db, "products/p3"), { variants: [...V3, { label: "D", price: 9, stock: 1 }] }),
  "removes a variant": (db) => updateDoc(doc(db, "products/p3"), { variants: [] }),
  "swaps two variants": (db) =>
    updateDoc(doc(db, "products/p3"), { variants: [V3[1], V3[0], V3[2]] }),
  "adds variants to a product that has none": (db) =>
    updateDoc(doc(db, "products/p4"), { variants: [{ label: "A", price: 9, stock: 1 }] }),
  "changes variant stock together with the product price": (db) =>
    updateDoc(doc(db, "products/p3"), { price: 1, variants: withStock(V3, 0, 2) }),
  "changes stock when there are 21 variants": (db) =>
    updateDoc(doc(db, "products/p21"), { variants: withStock(variantsN(21), 0, 9) }),
};
for (const [name, call] of Object.entries(variantAllowed)) {
  t(`anon ${name}`, () => assertSucceeds(call(asAnon())));
  t(`signed-in non-admin ${name}`, () => assertSucceeds(call(asUser())));
}
for (const [name, call] of Object.entries(variantRefused)) {
  t(`anon ${name} (refused)`, () => assertFails(call(asAnon())));
  t(`signed-in non-admin ${name} (refused)`, () => assertFails(call(asUser())));
}

t("admin changes a variant's price and adds a variant", async () => {
  const db = asAdmin();
  await assertSucceeds(
    updateDoc(doc(db, "products/p3"), { variants: V3.map((v, i) => (i === 0 ? { ...v, price: 1 } : v)) }),
  );
  await assertSucceeds(updateDoc(doc(db, "products/p3"), { variants: [...V3, { label: "D", price: 9, stock: 1 }] }));
});

// The way the app writes stock (see deductStockTransaction / restoreStockTransaction in src/firebase.js).
t("anon transaction updates one product twice (two flavors of the same product)", async () => {
  const db = asAnon();
  const p3 = doc(db, "products/p3");
  await assertSucceeds(
    runTransaction(db, async (transaction) => {
      const { variants } = (await transaction.get(p3)).data();
      transaction.update(p3, { variants: withStock(variants, 0, variants[0].stock - 1) });
      transaction.update(p3, { variants: withStock(variants, 1, variants[1].stock - 1) });
    }),
  );
});

t("anon restore: stock-only update on a product that has no stock field", async () => {
  await assertSucceeds(updateDoc(doc(asAnon(), "products/p7"), { stock: 3 }));
});

t("anon plain stock update on a product whose variants is []", async () => {
  await assertSucceeds(updateDoc(doc(asAnon(), "products/p6"), { stock: 4 }));
});

t("a claim of the string admin: \"true\" is not admin", async () => {
  const db = fs(env.authenticatedContext("s1", { admin: "true" }));
  await assertFails(setDoc(doc(db, "products/p9"), { nameKo: "새", price: 1, stock: 1 }));
  await assertFails(setDoc(doc(db, "categories/x"), { name: "x" }));
});
