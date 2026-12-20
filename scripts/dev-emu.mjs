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
// Product info test products (local emulator only): full, partial, and "no allergens" checked.
const base = { category: "noodle", brand: "NOVO", price: 12, stock: 15, sale: false, salePrice: 0, active: true, media: [], tiered: [], mixMatch: false, minQty: 0, descKo: "", descEn: "", tags: [], variants: [] };
await db.doc("products/p3").set({ ...base, nameKo: "소고기 야채 죽", nameEn: "Beef Veggie Porridge", image: "🥣", descKo: "부드럽게 끓인 소고기 야채 죽입니다.", descEn: "A soft beef and vegetable porridge.",
  tags: [{ label: "무염", color: "#E8F5E9", textColor: "#2E7D32" }],
  ageMonths: 6, ingredientsKo: "쌀(국산) 40%, 소고기(호주산) 10%, 양파, 당근, 대두유", ingredientsEn: "Rice (Korea) 40%, beef (Australia) 10%, onion, carrot, soybean oil",
  allergens: ["soy", "beef", "wheat"], allergenNoteKo: "땅콩을 사용한 제품과 같은 제조시설에서 제조", allergenNoteEn: "Made in a facility that also processes peanuts",
  storageKo: "냉동 보관, 해동 후 24시간 이내 섭취", storageEn: "Keep frozen. Use within 24 hours after thawing" });
await db.doc("products/p4").set({ ...base, nameKo: "사과퓨레", nameEn: "Apple Puree", image: "🍎", ageMonths: 4, storageKo: "개봉 후 냉장 보관" });
await db.doc("products/p5").set({ ...base, nameKo: "쌀과자", nameEn: "Rice Puffs", image: "🍘", ingredientsKo: "쌀(국산) 100%", allergens: [] });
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
