// Product info ("상품 정보"): age, ingredients, allergens, storage. Every field is optional.
// Pure functions only, no React and no Firebase.

// Korean labeling standard (19) plus sesame for US customers. key, Korean, English.
export const ALLERGENS = [
  ["eggs", "알류", "Eggs"], ["milk", "우유", "Milk"], ["buckwheat", "메밀", "Buckwheat"],
  ["peanut", "땅콩", "Peanuts"], ["soy", "대두", "Soybeans"], ["wheat", "밀", "Wheat"],
  ["mackerel", "고등어", "Mackerel"], ["crab", "게", "Crab"], ["shrimp", "새우", "Shrimp"],
  ["pork", "돼지고기", "Pork"], ["peach", "복숭아", "Peach"], ["tomato", "토마토", "Tomato"],
  ["sulfites", "아황산류", "Sulfites"], ["walnut", "호두", "Walnuts"], ["chicken", "닭고기", "Chicken"],
  ["beef", "쇠고기", "Beef"], ["squid", "오징어", "Squid"],
  ["shellfish", "조개류(굴·전복·홍합 포함)", "Shellfish (incl. oyster, abalone, mussel)"],
  ["pinenut", "잣", "Pine nuts"], ["sesame", "참깨", "Sesame"],
].map(([key, ko, en]) => ({ key, ko, en }));

const KEYS = ALLERGENS.map(a => a.key);

// "6개월부터" / "From 6 months". Anything that is not a whole number 0..36 gives "".
export function normalizeAge(v) {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 36 ? n : null;
}
export function ageLabel(months, lang) {
  const n = normalizeAge(months);
  if (n === null) return "";
  return lang === "en" ? `From ${n} month${n === 1 ? "" : "s"}` : `${n}개월부터`;
}
// Short card badge: "6개월+" / "6m+".
export function ageBadge(months, lang) {
  const n = normalizeAge(months);
  if (n === null) return "";
  return lang === "en" ? `${n}m+` : `${n}개월+`;
}

// Stored allergens: undefined/null/not an array = not entered (null). [] = admin ticked "none". Otherwise known keys only.
export function readAllergens(v) {
  if (!Array.isArray(v)) return null;
  return KEYS.filter(k => v.includes(k));
}
export function allergenNames(keys, lang) {
  const list = readAllergens(keys) || [];
  return list.map(k => { const a = ALLERGENS.find(x => x.key === k); return lang === "en" ? a.en : a.ko; });
}

// Admin form values -> fields to save. Every field is always returned, so saving over an existing
// product overwrites old values (updateDoc keeps fields it is not given): cleared text becomes "",
// cleared age and "not entered" allergens become null.
// form: { ageMonths, ingredientsKo, ingredientsEn, allergens (array of keys), allergenNone (bool), allergenNoteKo, allergenNoteEn, storageKo, storageEn }
export function toProductInfoFields(form = {}) {
  const txt = v => (typeof v === "string" ? v.trim() : "");
  const picked = KEYS.filter(k => (form.allergens || []).includes(k));
  let allergens = null;
  if (picked.length > 0) allergens = picked;
  else if (form.allergenNone) allergens = [];
  return {
    ageMonths: normalizeAge(form.ageMonths),
    ingredientsKo: txt(form.ingredientsKo), ingredientsEn: txt(form.ingredientsEn),
    allergens,
    allergenNoteKo: txt(form.allergenNoteKo), allergenNoteEn: txt(form.allergenNoteEn),
    storageKo: txt(form.storageKo), storageEn: txt(form.storageEn),
  };
}
// Stored product -> admin form values.
export function fromProductDoc(p = {}) {
  const a = readAllergens(p.allergens);
  return {
    ageMonths: normalizeAge(p.ageMonths) === null ? "" : String(normalizeAge(p.ageMonths)),
    ingredientsKo: p.ingredientsKo || "", ingredientsEn: p.ingredientsEn || "",
    allergens: a || [], allergenNone: !!a && a.length === 0,
    allergenNoteKo: p.allergenNoteKo || "", allergenNoteEn: p.allergenNoteEn || "",
    storageKo: p.storageKo || "", storageEn: p.storageEn || "",
  };
}

// What to show a customer. English falls back to Korean text (safety info is never hidden).
// Returns null when there is nothing to show. allergens: null = no line; [] = "none" line.
export function productInfo(p, lang) {
  if (!p) return null;
  const pick = (ko, en) => { const k = (ko || "").trim(), e = (en || "").trim(); return lang === "en" ? (e || k) : k; };
  const age = ageLabel(p.ageMonths, lang);
  const ingredients = pick(p.ingredientsKo, p.ingredientsEn);
  const list = readAllergens(p.allergens);
  const allergenNote = pick(p.allergenNoteKo, p.allergenNoteEn);
  const storage = pick(p.storageKo, p.storageEn);
  const info = { age, ingredients, allergens: list === null ? null : allergenNames(list, lang), allergenNote, storage };
  const any = age || ingredients || list !== null || allergenNote || storage;
  return any ? info : null;
}
export function hasProductInfo(p) { return productInfo(p, "ko") !== null; }
