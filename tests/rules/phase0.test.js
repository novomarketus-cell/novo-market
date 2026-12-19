import { test, before, after } from "node:test";
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import { setLogLevel, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection } from "firebase/firestore";
import { ref, uploadBytes, getBytes } from "firebase/storage";

setLogLevel("error");

let env, anon, user, admin;
const bytes = () => new Uint8Array([1, 2, 3]);
const fs = (ctx) => ctx.firestore();
const st = (ctx) => ctx.storage();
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
