// Pure helpers for the admin screens (today, orders, packing, stock, bulk shipping, customer messages).
// No React, no Firebase: everything takes plain order / product objects. America/Los_Angeles is the shop's clock.
import { toMs } from "../adminOrders.js";
import { fulfillMethodOf, originalMethod } from "../fulfill.js";
import { allRefunds, refundedTotal } from "../refunds.js";

const TZ = "America/Los_Angeles";
const HOUR = 3600000;
export const PAY_LATE_H = 72;   // no payment this many hours after the order
export const SHIP_LATE_H = 48;  // not shipped this many hours after the payment was confirmed
export const LOW_STOCK = 5;

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
// "2026-12-21": the calendar day in Los Angeles (not UTC).
export const laDay = ms => dayFmt.format(new Date(ms));

const stampFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" });
const KO_DOW = { Sun: "일", Mon: "월", Tue: "화", Wed: "수", Thu: "목", Fri: "금", Sat: "토" };
// "12/21(월) 오후 2:22" in Los Angeles time; the year ("2025/12/21(일) ...") only when it is not the current year. "" when the time is unknown.
export function fmtOrderAt(createdAt, now) {
  const ms = toMs(createdAt);
  if (!ms) return "";
  const p = Object.fromEntries(stampFmt.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  const h = Number(p.hour) % 24, h12 = h % 12 || 12;
  const yr = laDay(now ?? Date.now()).slice(0, 4) === p.year ? "" : `${p.year}/`;
  return `${yr}${p.month}/${p.day}(${KO_DOW[p.weekday] || ""}) ${h < 12 ? "오전" : "오후"} ${h12}:${p.minute}`;
}

// Sales for the small cards on the today screen. Same rule as before (not cancelled, not unpaid), but by the shop's own calendar day.
// week = today and the six days before it. Money sent back is taken off in the day of the order it belongs to;
// *Refund says how much. A cancelled order is out of the sales altogether, so its refunds are not taken off again.
export function salesSummary(orders, now) {
  const today = laDay(now), weekFrom = laDay(now - 6 * 24 * HOUR), month = today.slice(0, 7);
  let todayOrders = 0, todayRev = 0, weekOrders = 0, weekRev = 0, monthOrders = 0, monthRev = 0, todayRefund = 0, weekRefund = 0, monthRefund = 0;
  for (const o of orders || []) {
    if (!o || o.status === "cancelled") continue;
    const ms = toMs(o.createdAt);
    if (ms == null) continue;
    const day = laDay(ms), back = refundedTotal(o), total = (Number(o.total) || 0) - back;
    if (day === today) todayOrders++;
    if (day >= weekFrom && day <= today) weekOrders++;
    if (day.slice(0, 7) === month && day <= today) monthOrders++;
    if (o.status === "pending_payment") continue;
    if (day === today) { todayRev += total; todayRefund += back; }
    if (day >= weekFrom && day <= today) { weekRev += total; weekRefund += back; }
    if (day.slice(0, 7) === month && day <= today) { monthRev += total; monthRefund += back; }
  }
  return { todayOrders, todayRev, weekOrders, weekRev, monthOrders, monthRev, todayRefund, weekRefund, monthRefund };
}

// "ship" = parcel (delivery); everything else is handed over in person (Buena Park pickup, Irvine drop-off).
export const methodOf = o => (fulfillMethodOf(o) === "delivery" ? "ship" : "pickup");
export const isShip = o => methodOf(o) === "ship";
// What handing over is called on the buttons: "전달" for an order picked as an Irvine pickup (brought or met),
// "배달" for the shop's own drop-off, "픽업" for Buena Park.
export const handWord = o => {
  const m = fulfillMethodOf(o);
  if (m === "irvine_pickup" || (m === "irvine" && originalMethod(o) === "irvine_pickup")) return "전달";
  return m === "irvine" ? "배달" : "픽업";
};
// The ZIP areas that are (mostly) inside the city of Irvine.
const IRVINE_ZIPS = new Set(["92602", "92603", "92604", "92606", "92612", "92614", "92617", "92618", "92620", "92697"]);
// An Irvine pickup whose address is somewhere else: not refused, only marked for the owner.
export const outsideIrvine = o => {
  if (originalMethod(o) !== "irvine_pickup" || !["irvine_pickup", "irvine"].includes(fulfillMethodOf(o))) return false;
  const zip = String(o?.customer?.zip || "").trim();
  return !!zip && !IRVINE_ZIPS.has(zip);
};
export const isCookingStatus = o => !!o && (o.status === "confirmed" || o.status === "preparing");

export const isPayLate = (o, now) => {
  if (!o || o.status !== "pending_payment") return false;
  const c = toMs(o.createdAt);
  return c != null && now - c > PAY_LATE_H * HOUR;
};
// There is no "payment confirmed at" field on the order; updatedAt is the last change (confirm, prepare or tracking), so a late order can show up a little later than it is. Never earlier.
export const confirmedAtMs = o => toMs(o && o.updatedAt);
export const isShipLate = (o, now) => {
  if (!o || !isShip(o) || !isCookingStatus(o)) return false;
  const c = confirmedAtMs(o);
  return c != null && now - c > SHIP_LATE_H * HOUR;
};
// When the customer pressed "I Paid": the order was last changed at that moment (until the owner acts on it).
export const iPaidAtMs = o => (o && o.status === "payment_submitted" ? toMs(o.updatedAt) : null);

export const TABS = [
  { k: "submitted", l: "입금 확인" },
  { k: "ship", l: "발송 대기" },
  { k: "pickup", l: "픽업" },
  { k: "shipped", l: "발송됨" },
  { k: "pending", l: "미입금" },
  { k: "done", l: "완료/취소" },
  { k: "paylate", l: "입금 기한 지남", warn: true },
  { k: "shiplate", l: "발송 지연", warn: true },
  { k: "arch", l: "🗂 보관함" },
];
export const isArchived = o => !!(o && o.archived);
export const inTab = (o, tab, now) => {
  if (tab === "arch") return isArchived(o);
  if (isArchived(o)) return false; // archived orders only show in the archive tab (and in search)
  switch (tab) {
    case "submitted": return o.status === "payment_submitted";
    case "ship": return isShip(o) && isCookingStatus(o);
    case "pickup": return !isShip(o) && isCookingStatus(o);
    case "shipped": return o.status === "shipped";
    case "pending": return o.status === "pending_payment";
    case "done": return o.status === "delivered" || o.status === "cancelled";
    case "paylate": return isPayLate(o, now);
    case "shiplate": return isShipLate(o, now);
    default: return false;
  }
};
export const methodOk = (o, meth) => meth === "all" || methodOf(o) === meth;

const digits = s => String(s || "").replace(/\D/g, "");
// Order number, code, name, phone, sender name, email, Instagram and tracking number. Every word has to match.
export function matchOrder(o, q) {
  const words = String(q || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [o.orderNum, o.code, o.customer && o.customer.name, o.phone, o.senderName, o.email, o.igHandle, o.trackingNum].map(x => String(x || "").toLowerCase()).join(" \n ");
  const hayDigits = [o.phone, o.trackingNum].map(digits).join(" ");
  return words.every(w => hay.includes(w) || (digits(w).length >= 3 && digits(w) === w.replace(/[\s()-]/g, "") && hayDigits.includes(digits(w))));
}

export const byNewest = (a, b) => (toMs(b.createdAt) || 0) - (toMs(a.createdAt) || 0);

// What the one big button on an order does next. null = nothing to do (unpaid, delivered, cancelled).
export function nextStep(o) {
  switch (o.status) {
    case "payment_submitted": return { k: "pay", label: "결제 승인" };
    case "confirmed": return { k: "prep", label: "준비 시작" };
    case "preparing": return isShip(o) ? { k: "ship", label: "발송 처리" } : { k: "pickdone", label: `${handWord(o)} 완료` };
    case "shipped": return { k: "deliver", label: "배송 완료" };
    default: return null;
  }
}

export const addressLine = o => {
  const c = (o && o.customer) || {};
  if (fulfillMethodOf(o) === "buena_park") return "부에나파크 픽업";
  const cityLine = [c.city, [c.state, c.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [c.address, c.addr2, cityLine].filter(Boolean).join(", ");
};

export const itemLabel = it => `${it.name || it.id || "?"}${it.variant ? ` (${it.variant})` : ""}`;

// Packing list: per product (and flavor) totals over the orders, in the order they first appear.
export function packTotals(orders) {
  const m = new Map();
  for (const o of orders || []) for (const it of Array.isArray(o.items) ? o.items : []) {
    const q = Number(it && it.qty);
    if (!it || !Number.isFinite(q) || q <= 0) continue;
    const key = `${it.id || it.name}\u0000${it.variant || ""}`;
    const e = m.get(key) || { label: itemLabel(it), qty: 0 };
    e.qty += q;
    m.set(key, e);
  }
  return [...m.values()];
}

// Items that are low (≤5) or out, per flavor when a product has flavors. Only products on sale.
export function lowItems(products) {
  const out = [];
  for (const p of products || []) {
    if (!p || !p.active) continue;
    const name = p.nameKo || p.nameEn || p.id;
    if (Array.isArray(p.variants) && p.variants.length) {
      for (const v of p.variants) { const s = Number(v.stock) || 0; if (s <= LOW_STOCK) out.push({ key: `${p.id}\u0000${v.label}`, pid: p.id, variant: v.label, name: `${name} (${v.label})`, stock: s }); }
    } else { const s = Number(p.stock) || 0; if (s <= LOW_STOCK) out.push({ key: `${p.id}\u0000`, pid: p.id, variant: null, name, stock: s }); }
  }
  return out;
}

// Pasted "order number,tracking number" lines (comma, tab or semicolon; a header line is skipped). → { rows, bad }
export function parseTrackingPaste(text) {
  const rows = [], bad = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/[,\t;]/).map(s => s.trim().replace(/^"|"$/g, ""));
    if (parts.length < 2 || !parts[0] || !parts[1]) { bad.push(line); continue; }
    if (/^order/i.test(parts[0]) || /^(주문)/.test(parts[0])) continue;
    rows.push({ orderNum: parts[0], trackingNum: parts.slice(1).join(" ").trim() });
  }
  return { rows, bad };
}

// Customer notices (copy only). Never promise an arrival day or a period; the facts we may say: shipped by Ground, 1-2 days after payment is confirmed, tracking number sent.
export const SHIP_REASONS = [
  { k: "soon", l: "곧 보내드릴게요" },
  { k: "stock", l: "재고 입고 대기" },
  { k: "off", l: "휴무" },
  { k: "other", l: "기타 (직접 입력)" },
];
export const orderLang = o => (o && o.lang === "en" ? "en" : "ko");
export const money = n => `$${(Number(n) || 0).toFixed(2)}`;
// The payment line of an order's detail. "" when the order says nothing about a payment.
export const PAY_NAME = { venmo: "Venmo", zelle: "Zelle", cash: "Cash" };
export const paymentText = o => {
  const method = o.paymentMethod ? PAY_NAME[o.paymentMethod] || o.paymentMethod : "";
  const sender = o.senderName ? `보낸 사람 ${o.senderName}` : method ? "보낸 사람 이름 없음" : "";
  return [method, sender].filter(Boolean).join(" · ");
};
export function noticeText(o, kind, reason, lang) {
  const en = lang === "en", nm = (o.customer && o.customer.name) || "", id = o.orderNum || "", t = money(o.total);
  if (kind === "pay") return en
    ? `Hi ${nm}, this is NOVO MARKET. We have not received payment for order ${id} (${t}) yet. Please send it by Venmo or Zelle, then tap "I Paid" on your order page. If you already paid, reply with the sender name and we will check. Thank you!`
    : `안녕하세요, NOVO MARKET입니다. ${nm}님, 주문 ${id}(${t})의 입금이 아직 확인되지 않았어요. Venmo 또는 Zelle로 보내신 뒤 주문 페이지에서 "I Paid"를 눌러 주세요. 이미 보내셨다면 보낸 분 성함을 알려 주시면 확인할게요. 감사합니다.`;
  const head = en ? `Hi ${nm}, this is NOVO MARKET. Your payment for order ${id} is confirmed. ` : `안녕하세요, NOVO MARKET입니다. ${nm}님, 주문 ${id}은 결제가 확인되었어요. `;
  const how = {
    delivery: en ? "We ship by Ground and will send you the tracking number once it ships." : "발송하면 Ground로 보내고 송장번호를 안내드릴게요.",
    irvine: en ? "We will bring it to you ourselves." : "저희가 직접 가져다드릴게요.",
    buena_park: en ? "You can pick it up in Buena Park." : "부에나파크에서 픽업하실 수 있게 준비할게요.",
    irvine_pickup: en ? "We'll tell you the place and time." : "장소와 시간은 따로 알려드릴게요.",
  }[fulfillMethodOf(o)];
  const tail = en ? ` ${how} Thank you for your patience.` : ` ${how} 기다려 주셔서 감사합니다.`;
  if (reason === "stock") return head + (en ? "We are waiting for some items to be restocked, so shipping is delayed." : "일부 상품의 재고 입고를 기다리고 있어 발송이 늦어지고 있어요.") + tail;
  if (reason === "off") return head + (en ? "We were closed for a break, so shipping is delayed." : "휴무로 발송이 늦어지고 있어요.") + tail;
  if (reason === "other") return head + (en ? "(write the reason here)" : "(여기에 사유를 적어 주세요)") + tail;
  return head + (en ? "We are getting your order ready." : "지금 준비하고 있어요.") + tail;
}

// ---- Notices (pay / ship) sent by email or recorded as copied; order.notices = [{ kind, method, at }] ----
export const noticesOf = (o, kind) => (Array.isArray(o && o.notices) ? o.notices : []).filter(n => n && n.kind === kind && (n.method === "email" || n.method === "copy")).sort((a, b) => (toMs(a.at) || 0) - (toMs(b.at) || 0));
export const lastNotice = (o, kind) => { const l = noticesOf(o, kind); return l.length ? l[l.length - 1] : null; };
export const NOTICE_NAME = { pay: "입금 안내", ship: "발송 안내" };
export const METHOD_NAME = { email: "이메일", copy: "문구 복사" };
// The server only accepts a pay notice while the order is unpaid and a ship notice while it is confirmed or being prepared.
export const noticeAllowed = (o, kind) => !!o && (kind === "pay" ? o.status === "pending_payment" : kind === "ship" ? isCookingStatus(o) : false);
export const hasAnyNotice = o => noticesOf(o, "pay").length + noticesOf(o, "ship").length > 0;
// "12/21(월) 오후 2:22" or "" for the record line.
export const noticeLine = (n, now) => `${NOTICE_NAME[n.kind]} 보냄 · ${fmtOrderAt(n.at, now) || "시각 모름"} · ${METHOD_NAME[n.method]}`;

// ---- Archive and delete ----
// Archiving is only for finished orders (delivered / cancelled). Taking one out of the archive works in any state.
export const canArchive = o => !!o && !o.archived && (o.status === "delivered" || o.status === "cancelled");
// Delete only an order that was cancelled before any payment (paymentStatus "unpaid", no sender name). Old orders without paymentStatus stay archive-only. The server checks it again.
export const canDeleteOrder = o => !!o && o.status === "cancelled" && o.paymentStatus === "unpaid" && !o.senderName && !allRefunds(o).length;
export const noteOf = o => String((o && o.adminNote) || "");
export const NOTE_MAX = 500;

// ---- Products: archived products are hidden from the normal list; only products that no order ever mentioned can be deleted ----
export const isArchivedProduct = p => !!(p && p.archived);
export function productsWithOrders(orders) {
  const ids = new Set();
  for (const o of orders || []) for (const it of Array.isArray(o && o.items) ? o.items : []) if (it && it.id != null) ids.add(String(it.id));
  return ids;
}
export const canDeleteProduct = (p, orders) => !!p && !productsWithOrders(orders).has(String(p.id));
