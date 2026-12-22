// Shared setup for the emulator tests (`npm run test:emu`). Not a test file itself.
import { randomUUID } from "node:crypto";
import { getDb } from "../../server/firebaseAdmin.js";

export const PROJECT = process.env.GCLOUD_PROJECT || "demo-novo";

// Refuse to run anywhere but the emulators.
export const requireEmulators = () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw new Error("Emulator hosts are not set. Run these tests with `npm run test:emu` so they never reach a real project.");
  if (!PROJECT.startsWith("demo-")) throw new Error("The emulator project must be a demo- project.");
};

export const db = () => getDb();

export const clearFirestore = async () => {
  const r = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  if (!r.ok) throw new Error("could not clear the Firestore emulator: " + r.status);
};

// The shop is closed until settings/site says open (server/siteState.js).
export const openSite = (open = true) => db().doc("settings/site").set({ open });
export const seedProduct = (id, data) => db().doc(`products/${id}`).set({ nameKo: id, nameEn: id, active: true, ...data });
export const stockOf = async id => (await db().doc(`products/${id}`).get()).data().stock;
export const variantStock = async (id, label) => (await db().doc(`products/${id}`).get()).data().variants.find(v => v.label === label).stock;

let n = 0;
// A complete order form. Puff ($20) delivered to a California ZIP ($9 shipping). Every call gets a new requestId,
// email and phone unless overridden.
export const valid = (over = {}) => {
  n += 1;
  const tail = String(1000 + n).slice(-4);
  return {
    name: "Test Buyer", phone: `(714) 555-${tail}`, email: `buyer${n}@example.test`, igHandle: "",
    deliveryMethod: "delivery", address: "123 MAPLE ST", city: "Irvine", state: "CA", zip: "92618", gateCode: "",
    lang: "en", promoCode: "", requestId: "req-" + randomUUID(), expectedTotal: 29,
    lines: [{ id: "puff", qty: 1 }],
    ...over,
  };
};

// The stored order document for a token (test-side read).
export const orderByToken = async token => {
  const s = await db().collection("orders").where("token", "==", token).get();
  return s.empty ? null : { id: s.docs[0].id, ...s.docs[0].data() };
};

export const countDocs = async path => (await db().collection(path).get()).size;

// Writes an order document directly, the way an old order or a test fixture would look.
export const seedOrder = async (data) => {
  const ref = db().collection("orders").doc();
  await ref.set({
    orderNum: "NM-" + Math.floor(Math.random() * 1e8), token: randomUUID().replace(/-/g, "").padEnd(43, "a").slice(0, 43),
    deliveryMethod: "delivery", items: [{ id: "puff", name: "Puff", price: 20, qty: 1 }],
    subtotal: 20, discount: 0, shipping: 9, total: 29,
    customer: { name: "OLD BUYER", address: "1 OLD ST", city: "IRVINE", state: "CA", zip: "92618", gateCode: "" },
    phone: "(714) 555-0000", email: "old@example.test", lang: "ko", trackingNum: "",
    ...data,
  });
  return ref.id;
};

const AUTH = () => `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
// An ID token for an email/password account in the Auth emulator.
export const idTokenFor = async (email, password) => {
  const r = await fetch(`${AUTH()}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.idToken) throw new Error("sign-in failed in the Auth emulator");
  return j.idToken;
};
