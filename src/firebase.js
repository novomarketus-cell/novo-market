import { initializeApp } from "firebase/app";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  onAuthStateChanged,
  connectAuthEmulator,
} from "firebase/auth";
import {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  doc,
  onSnapshot,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  orderBy,
  serverTimestamp,
  runTransaction,
} from "firebase/firestore";
import {
  getStorage,
  connectStorageEmulator,
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
} from "firebase/storage";

// Local emulators only (npm run dev:emu): needs the Vite dev server and the flag, so a production build never uses them.
const USE_EMULATORS = import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === "1";

// Firebase Config
const firebaseConfig = {
  apiKey: "AIzaSyDCQ6jdlGAdGskr5jibgGVqSZx6z0GKYMc",
  authDomain: "novo-market-us.firebaseapp.com",
  // In emulator mode, the seeded demo project, never the real one's namespace.
  projectId: USE_EMULATORS ? "demo-novo" : "novo-market-us",
  storageBucket: "novo-market-us.firebasestorage.app",
  messagingSenderId: "410563440677",
  appId: "1:410563440677:web:f7e1ef5742457660c4cfcc",
  measurementId: "G-YRMQRGMNYX",
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const storage = getStorage(app);
const auth = getAuth(app);

if (USE_EMULATORS) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
}

// ═══════════════════════════════════════════
// AUTH (Firebase Authentication — email/password)
// ═══════════════════════════════════════════

export async function loginAdmin(email, password) {
  const result = await signInWithEmailAndPassword(auth, email, password);
  return result.user;
}

export async function logoutAdmin() {
  await fbSignOut(auth);
}

// Subscribe to auth state changes. Callback receives the current user or null.
// Returns an unsubscribe function.
export function subscribeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

// ID token claims of a signed-in user. `true` forces a refresh, so a claim set
// moments ago is not missing from a cached token.
export async function getAdminClaims(user) {
  return (await user.getIdTokenResult(true)).claims;
}

// Current user's ID token, or null when signed out.
export async function getAdminIdToken() {
  const user = auth.currentUser;
  return user ? user.getIdToken() : null;
}

// ═══════════════════════════════════════════
// PRODUCTS
// ═══════════════════════════════════════════

export function subscribeProducts(callback) {
  const q = query(collection(db, "products"));
  return onSnapshot(q, (snapshot) => {
    const products = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
    callback(products, { fromCache: snapshot.metadata.fromCache }); // fromCache + empty means the server could not be reached
  });
}

export async function addProduct(data) {
  const { id, ...rest } = data;
  await setDoc(doc(db, "products", id), rest);
}

export async function updateProduct(id, data) {
  await updateDoc(doc(db, "products", id), data);
}

export async function deleteProduct(id) {
  await deleteDoc(doc(db, "products", id));
}

// Update the `order` field on many products at once (drag-and-drop reorder).
// `orderedIds` is an array of product IDs in the desired display order.
// Uses Firestore batched writes — atomic, single round-trip.
// Firestore caps batches at 500 operations; that's plenty for a catalog.
export async function reorderProducts(orderedIds) {
  const batch = writeBatch(db);
  orderedIds.forEach((id, index) => {
    batch.update(doc(db, "products", id), { order: index });
  });
  await batch.commit();
}

// ═══════════════════════════════════════════
// ORDERS
// ═══════════════════════════════════════════

export function subscribeOrders(callback) {
  const q = query(collection(db, "orders"));
  return onSnapshot(q, (snapshot) => {
    const orders = snapshot.docs.map((doc) => ({
      _docId: doc.id,
      ...doc.data(),
    }));
    callback(orders);
  });
}

export async function addOrder(data) {
  const docRef = await addDoc(collection(db, "orders"), {
    ...data,
    createdAt: serverTimestamp(),
  });
  return docRef.id;
}

export async function updateOrderStatus(docId, status) {
  await updateDoc(doc(db, "orders", docId), { status });
}

export async function updateOrderField(docId, fields) {
  await updateDoc(doc(db, "orders", docId), fields);
}

export async function deleteOrder(docId) {
  await deleteDoc(doc(db, "orders", docId));
}

// ═══════════════════════════════════════════
// ATOMIC STOCK DEDUCTION (prevents race condition)
// ═══════════════════════════════════════════
// items: [{ id, qty, name }]
// Throws error if any product is missing or stock is insufficient.
export async function deductStockTransaction(items) {
  await runTransaction(db, async (transaction) => {
    const refs = items.map((it) => ({
      item: it,
      ref: doc(db, "products", it.id),
    }));
    // Read all first
    const snaps = [];
    for (const r of refs) {
      const snap = await transaction.get(r.ref);
      if (!snap.exists()) {
        throw new Error(`PRODUCT_NOT_FOUND:${r.item.name || r.item.id}`);
      }
      const data = snap.data();
      if (r.item.variant && data.variants) {
        // Variant-level stock
        const vIdx = data.variants.findIndex(v => v.label === r.item.variant);
        if (vIdx === -1) throw new Error(`VARIANT_NOT_FOUND:${r.item.variant}`);
        const vStock = data.variants[vIdx].stock || 0;
        if (vStock < r.item.qty) {
          throw new Error(`INSUFFICIENT_STOCK:${r.item.name || r.item.id} (${r.item.variant}):${vStock}`);
        }
        snaps.push({ ref: r.ref, data, vIdx, current: vStock, qty: r.item.qty, isVariant: true });
      } else {
        // Product-level stock
        const current = data.stock || 0;
        if (current < r.item.qty) {
          throw new Error(`INSUFFICIENT_STOCK:${r.item.name || r.item.id}:${current}`);
        }
        snaps.push({ ref: r.ref, current, qty: r.item.qty, isVariant: false });
      }
    }
    // Then write
    for (const s of snaps) {
      if (s.isVariant) {
        const updatedVariants = [...s.data.variants];
        updatedVariants[s.vIdx] = { ...updatedVariants[s.vIdx], stock: s.current - s.qty };
        transaction.update(s.ref, { variants: updatedVariants });
      } else {
        transaction.update(s.ref, { stock: s.current - s.qty });
      }
    }
  });
}

// ═══════════════════════════════════════════
// ATOMIC STOCK RESTORATION (reverse of deduction)
// ═══════════════════════════════════════════
// items: [{ id, qty, variant? }]
export async function restoreStockTransaction(items) {
  if (!items || items.length === 0) return;
  await runTransaction(db, async (transaction) => {
    const refs = items.map((it) => ({
      item: it,
      ref: doc(db, "products", it.id),
    }));
    const snaps = [];
    for (const r of refs) {
      const snap = await transaction.get(r.ref);
      if (!snap.exists()) continue; // product may have been deleted
      const data = snap.data();
      if (r.item.variant && data.variants) {
        const vIdx = data.variants.findIndex(v => v.label === r.item.variant);
        if (vIdx === -1) continue; // variant may have been removed
        const vStock = data.variants[vIdx].stock || 0;
        snaps.push({ ref: r.ref, data, vIdx, current: vStock, qty: r.item.qty, isVariant: true });
      } else {
        const current = data.stock || 0;
        snaps.push({ ref: r.ref, current, qty: r.item.qty, isVariant: false });
      }
    }
    for (const s of snaps) {
      if (s.isVariant) {
        const updatedVariants = [...s.data.variants];
        updatedVariants[s.vIdx] = { ...updatedVariants[s.vIdx], stock: s.current + s.qty };
        transaction.update(s.ref, { variants: updatedVariants });
      } else {
        transaction.update(s.ref, { stock: s.current + s.qty });
      }
    }
  });
}

// ═══════════════════════════════════════════
// CANCEL ORDER (set status + restore stock atomically)
// ═══════════════════════════════════════════
export async function cancelOrderWithRestock(docId, items) {
  await restoreStockTransaction(items);
  await updateDoc(doc(db, "orders", docId), { status: "cancelled" });
}

// ═══════════════════════════════════════════
// DELETE ORDER (restore stock + remove document)
// ═══════════════════════════════════════════
export async function deleteOrderWithRestock(docId, items) {
  await restoreStockTransaction(items);
  await deleteDoc(doc(db, "orders", docId));
}

// ═══════════════════════════════════════════
// ADJUST STOCK FOR ORDER EDITS
// ═══════════════════════════════════════════
// oldItems & newItems: [{ id, qty, variant? }]
// Calculates diff and deducts/restores accordingly
// Uses composite key (id + variant) so variant items are tracked separately
export async function adjustStockForOrderEdit(oldItems, newItems) {
  const keyOf = (it) => it.variant ? `${it.id}__${it.variant}` : it.id;
  const meta = {}; // key -> { id, variant }
  const diff = {};
  for (const it of oldItems) {
    const k = keyOf(it);
    meta[k] = { id: it.id, variant: it.variant };
    diff[k] = -(it.qty || 0);
  }
  for (const it of newItems) {
    const k = keyOf(it);
    meta[k] = { id: it.id, variant: it.variant };
    diff[k] = (diff[k] || 0) + (it.qty || 0);
  }
  const toDeduct = [];
  const toRestore = [];
  for (const [k, delta] of Object.entries(diff)) {
    if (delta > 0) toDeduct.push({ id: meta[k].id, variant: meta[k].variant, qty: delta });
    if (delta < 0) toRestore.push({ id: meta[k].id, variant: meta[k].variant, qty: -delta });
  }
  if (toRestore.length > 0) await restoreStockTransaction(toRestore);
  if (toDeduct.length > 0) await deductStockTransaction(toDeduct);
}

// Subscribe to orders filtered by phone number (for customer order history)
export function subscribeOrdersByPhone(phone, callback) {
  const q = query(collection(db, "orders"), where("phone", "==", phone));
  return onSnapshot(q, (snapshot) => {
    const orders = snapshot.docs.map((doc) => ({
      _docId: doc.id,
      ...doc.data(),
    }));
    callback(orders);
  });
}

// ═══════════════════════════════════════════
// CATEGORIES
// ═══════════════════════════════════════════

export function subscribeCategories(callback) {
  const q = query(collection(db, "categories"));
  return onSnapshot(q, (snapshot) => {
    const cats = {};
    snapshot.docs.forEach((doc) => {
      cats[doc.id] = doc.data();
    });
    callback(cats);
  });
}

export async function saveCategory(id, data) {
  await setDoc(doc(db, "categories", id), data);
}

export async function deleteCategory(id) {
  await deleteDoc(doc(db, "categories", id));
}

// ═══════════════════════════════════════════
// PROMOS
// ═══════════════════════════════════════════

export function subscribePromos(callback) {
  const q = query(collection(db, "promos"));
  return onSnapshot(q, (snapshot) => {
    const promos = snapshot.docs.map((doc) => ({
      _docId: doc.id,
      ...doc.data(),
    }));
    callback(promos);
  });
}

export async function addPromo(data) {
  await setDoc(doc(db, "promos", data.code), data);
}

export async function updatePromo(code, data) {
  await updateDoc(doc(db, "promos", code), data);
}

export async function deletePromo(code) {
  await deleteDoc(doc(db, "promos", code));
}

// ═══════════════════════════════════════════
// MEDIA UPLOAD (Firebase Storage)
// ═══════════════════════════════════════════

export async function uploadProductMedia(productId, file, index) {
  const ext = file.name.split(".").pop() || "jpg";
  const path = `products/${productId}/${index}_${Date.now()}.${ext}`;
  const fileRef = storageRef(storage, path);
  await uploadBytes(fileRef, file);
  const url = await getDownloadURL(fileRef);
  return url;
}

// Admin page only: one order's history (orders/{id}/events), read-only. onError gets the error if the read is refused.
export function subscribeOrderEvents(orderId, callback, onError) {
  const q = query(collection(db, "orders", orderId, "events"), orderBy("at", "desc"));
  return onSnapshot(q, (snapshot) => callback(snapshot.docs.map((d) => ({ id: d.id, ...d.data() }))), onError);
}
