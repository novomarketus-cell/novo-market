// Local-only dev run: seeds the Firebase emulators, then starts Vite wired to them.
// Started by `npm run dev:emu` (inside `firebase emulators:exec`). Never touches production.
// Vite also answers /api/order and /api/admin on the same port (vite.config.js), using the emulators
// through the FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST set below.
import { spawn } from "node:child_process";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";

// Test accounts that exist only in the local emulator. Not secrets; not real accounts.
const PASSWORD = "test-only-123";
const ADMIN_EMAIL = "admin@example.test";
const USER_EMAIL = "user@example.test";

initializeApp({ projectId: "demo-novo" });
const auth = getAuth();
const db = getFirestore();

const admin = await auth.createUser({ email: ADMIN_EMAIL, password: PASSWORD });
await auth.setCustomUserClaims(admin.uid, { admin: true });
await auth.createUser({ email: USER_EMAIL, password: PASSWORD });

await db.doc("categories/noodle").set({ nameKo: "국수", nameEn: "Noodles" });
await db.doc("products/p1").set({
  category: "noodle", brand: "NOVO", nameKo: "아이국수", nameEn: "Baby Noodles",
  price: 8.5, stock: 20, image: "🍜", sale: false, salePrice: 0, active: true,
  media: [], tiered: [], mixMatch: false, minQty: 0, descKo: "", descEn: "", tags: [], variants: [],
});
await db.doc("products/p2").set({
  category: "noodle", brand: "NOVO", nameKo: "당근구마", nameEn: "Carrot Sweet Potato",
  price: 10, stock: 9, image: "🥕", sale: false, salePrice: 0, active: true,
  media: [], tiered: [], mixMatch: false, minQty: 0, descKo: "", descEn: "", tags: [], variants: [],
});
await db.doc("promos/TEST10").set({ code: "TEST10", type: "percent", value: 10, minOrder: 0, active: true });
console.log(`Seeded ${ADMIN_EMAIL} (admin), ${USER_EMAIL} (no claim), 2 products, 1 category, promo TEST10.`);
console.log("Order API on the same port: POST http://localhost:5174/api/order and /api/admin (JSON only).");

// 5174, not 5173: the normal dev server may be running on 5173.
const vite = spawn("node_modules/.bin/vite", ["--port", "5174", "--strictPort"], {
  stdio: "inherit",
  env: { ...process.env, VITE_USE_EMULATORS: "1" },
});
// Stop Vite with this script, and exit with Vite's exit code.
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => vite.kill(sig));
vite.on("exit", code => process.exit(code ?? 0));
