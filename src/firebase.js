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
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  orderBy,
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
