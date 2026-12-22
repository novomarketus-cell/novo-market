// Pure helpers for editing products: the inline fields in the product list, which fields go through the change history
// (productSave), how history values read in Korean, and which orders a bulk "start preparing" touches.
import { allergenNames } from "../productInfo.js";
import { money } from "./adminLogic.js";
import { errKo } from "../adminOrders.js";

// Product fields saved through productSave so that they get a history entry: everything the form saves except stock
// (the same list the server accepts, server/productHistory.js). Value = what a missing field means.
const INFO_DEFAULTS = {
  image: "📦", media: [], variants: [], archived: false, category: "", brand: "", nameKo: "", nameEn: "", price: 0, sale: false, salePrice: 0, active: true,
  tiered: [], mixMatch: false, minQty: 0, packStep: 0, descKo: "", descEn: "", tags: [], relatedIds: [],
  ageMonths: null, ingredientsKo: "", ingredientsEn: "", allergens: null, allergenNoteKo: "", allergenNoteEn: "", storageKo: "", storageEn: "",
};
export const INFO_FIELDS = Object.keys(INFO_DEFAULTS);

const stable = v => Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
// An option's stock is not part of the comparison: stock is changed by its own path.
const seen = (k, v) => (k === "variants" && Array.isArray(v) ? v.map(({ stock, ...rest }) => rest) : v);
// The fields of `after` that differ from `before` (the product as the owner opened it).
export function infoPatch(before, after) {
  const out = {};
  for (const k of INFO_FIELDS) {
    if (!(k in after)) continue;
    const a = before[k] === undefined ? INFO_DEFAULTS[k] : before[k];
    const b = after[k] === undefined ? INFO_DEFAULTS[k] : after[k];
    if (JSON.stringify(stable(seen(k, a))) !== JSON.stringify(stable(seen(k, b)))) out[k] = after[k];
  }
  return out;
}

export const hasOptions = p => Array.isArray(p && p.variants) && p.variants.some(v => v && v.label);
const nameOf = p => p.nameKo || p.nameEn || p.id;
const onOff = v => (v ? "판매 중" : "판매 안 함");

// One inline edit. field: "price" | "salePrice" | "active" | "stock" (with `variant` for an option).
// → { same: true } | { error } | { ok: true, patch | stock, line, warn? }. Same rules as the product form.
export function quickEdit(p, field, input, variant) {
  const name = nameOf(p);
  if (field === "active") {
    const next = !!input, cur = p.active !== false;
    return next === cur ? { same: true } : { ok: true, patch: { active: next }, line: `${name} ${onOff(cur)} → ${onOff(next)}` };
  }
  const text = String(input ?? "").trim();
  const n = Number(text);
  if (field === "salePrice") {
    const cur = p.sale ? Number(p.salePrice) || 0 : null;
    const curText = cur ? money(cur) : "없음";
    if (text === "") return cur === null ? { same: true } : { ok: true, patch: { sale: false }, line: `${name} 세일가 ${curText} → 없음` };
    if (!Number.isFinite(n)) return { error: "세일 가격은 숫자여야 합니다" };
    if (n <= 0) return { error: "세일 가격은 0보다 커야 합니다 (세일을 끄려면 칸을 비워 주세요)" };
    if (Number(p.price) > 0 && n >= Number(p.price)) return { error: "세일가격은 정가보다 낮아야 합니다" };
    if (cur === n) return { same: true };
    return { ok: true, patch: { sale: true, salePrice: n }, line: `${name} 세일가 ${curText} → ${money(n)}` };
  }
  const what = field === "stock" ? "재고" : "가격($)";
  if (text === "") return { error: `${what}을(를) 입력하세요` };
  if (!Number.isFinite(n)) return { error: `${what}은(는) 숫자여야 합니다` };
  if (n < 0) return { error: `${what}은(는) 0 이상이어야 합니다` };
  if (field === "stock") {
    if (!Number.isInteger(n)) return { error: "재고는 정수여야 합니다" };
    const cur = Number(variant != null ? (p.variants || []).find(v => v.label === variant)?.stock : p.stock) || 0;
    if (n === cur) return { same: true };
    return { ok: true, stock: n, line: `${name}${variant != null ? ` (${variant})` : ""} 재고 ${cur}개 → ${n}개` };
  }
  const cur = Number(p.price) || 0;
  if (n === cur) return { same: true };
  if (n > 0 && p.sale && Number(p.salePrice) >= n) return { error: `세일가(${money(p.salePrice)})보다 높아야 합니다. 세일가를 먼저 바꿔 주세요` };
  const warn = n === 0 ? "가격이 0이면 고객 화면에는 구매 버튼 대신 '인스타그램으로 가격 묻기'가 나와요." : undefined;
  return { ok: true, patch: { price: n }, line: `${name} 가격 ${money(cur)} → ${money(n)}`, ...(warn ? { warn } : {}) };
}

// ---- History ----
export const FIELD_KO = {
  category: "카테고리", brand: "브랜드", nameKo: "상품명(한국어)", nameEn: "상품명(영어)", price: "가격", sale: "세일", salePrice: "세일가", active: "판매",
  tiered: "수량별 할인", mixMatch: "옵션 섞어 수량 합산", minQty: "최소 구매 수량", packStep: "묶음 단위", descKo: "설명(한국어)", descEn: "설명(영어)",
  tags: "태그", relatedIds: "함께 보면 좋은 상품", ageMonths: "월령", ingredientsKo: "원재료(한국어)", ingredientsEn: "원재료(영어)", allergens: "알레르기",
  allergenNoteKo: "알레르기 메모(한국어)", allergenNoteEn: "알레르기 메모(영어)", storageKo: "보관 방법(한국어)", storageEn: "보관 방법(영어)",
  variants: "옵션", image: "이모지", media: "사진·영상", archived: "보관함",
};
const clip = s => (s.length > 60 ? `${s.slice(0, 60)}…` : s);
export function formatValue(field, v, nameById) {
  if (field === "active") return onOff(v !== false);
  if (field === "sale") return v ? "세일 중" : "세일 아님";
  if (field === "archived") return v ? "보관함" : "목록에 있음";
  if (typeof v === "boolean") return v ? "켜짐" : "꺼짐";
  if (field === "allergens" && Array.isArray(v)) return v.length ? clip(allergenNames(v, "ko").join(", ")) : "알레르기 성분 없음";
  if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) return "없음";
  if (field === "price" || field === "salePrice") return money(v);
  if (field === "tiered") return clip(v.map(t => `${t.qty}개부터 ${money(t.price)}`).join(", "));
  if (field === "tags") return clip(v.map(t => t.label).join(", "));
  if (field === "variants") return clip(v.map(o => `${o.label} ${money(o.price)}`).join(", "));
  if (field === "media") return `${v.length}개`;
  if (field === "relatedIds") return clip(v.map(id => (nameById && nameById(id)) || id).join(", "));
  if (field === "ageMonths") return `${v}개월부터`;
  return clip(typeof v === "object" ? JSON.stringify(v) : String(v));
}
export const changeLines = (fields, nameById) => Object.entries(fields || {}).map(([field, x]) => ({
  field, label: FIELD_KO[field] || field, before: formatValue(field, x && x.before, nameById), after: formatValue(field, x && x.after, nameById),
}));

// What the owner should know before an undo: the server brings removed (or renamed) options back with 0 stock, and
// undoing "options turned on" can show the product's old stock number again.
export function revertWarnings(fields) {
  const v = fields && fields.variants;
  if (!v) return [];
  const before = Array.isArray(v.before) ? v.before : [], after = Array.isArray(v.after) ? v.after : [];
  const back = before.map(o => o.label).filter(l => !after.some(o => o.label === l));
  const out = [];
  if (back.length) out.push(`다시 생기는 옵션(${back.join(", ")})의 재고는 0으로 돌아와요. 되돌린 뒤 재고를 넣어 주세요.`);
  if (!before.length && after.length) out.push("옵션이 없어지면 상품 재고가 예전 숫자로 보일 수 있어요. 되돌린 뒤 재고를 확인해 주세요.");
  return out;
}
export function revertErrorText(e) {
  const fields = e && e.code === "changed_since" && e.detail && Array.isArray(e.detail.fields) ? e.detail.fields : [];
  return errKo(e) + (fields.length ? ` (바뀐 항목: ${fields.map(f => FIELD_KO[f] || f).join(", ")})` : "");
}

// The product form turned options on or off: how much the product's own stock has to move (by the stock action, productSave
// never writes it). Removed: the typed number is what the owner wants. Added: only when the owner changed the box.
export const shapeStockDelta = ({ removed, typed, initial, live }) => (removed || typed !== initial ? typed - live : 0);

// ---- Bulk "start preparing": only confirmed orders can start; the others are counted as skipped ----
export function prepTargets(orders, ids) {
  const picked = ids.map(id => orders.find(o => o._docId === id)).filter(Boolean);
  const go = picked.filter(o => o.status === "confirmed");
  return { go, skip: picked.length - go.length };
}
