// Admin order screen helpers: Korean messages for server refusals, and what each order is doing to the stock.
// Pure. Old orders (no code, token, paymentStatus or stockDeducted) must give sensible answers too.

export const ACTIVE = ["pending_payment", "payment_submitted", "confirmed", "preparing"];

const ERR_KO = {
  bad_transition: "지금 주문 상태에서는 할 수 없는 동작이에요. 화면을 새로고침해서 현재 상태를 확인해 주세요",
  out_of_stock: "재고가 부족해요",
  needs_review: "예전 주문이라 재고가 빠졌는지 알 수 없어요. '🧹 정리 필요'에서 '이미 빠져 있음' 또는 '아직 안 빠짐'을 먼저 골라 주세요",
  not_payable: "이 주문은 지금 결제를 받을 수 없는 상태예요",
  not_found: "찾을 수 없어요 (이미 지워졌거나 번호가 달라요)",
  would_go_negative: "재고가 0보다 적어질 수는 없어요",
  unauthorized: "로그인이 만료됐어요. 다시 로그인해 주세요",
  forbidden: "관리자 권한이 없는 계정이에요",
  network: "인터넷 연결을 확인하고 다시 시도해 주세요",
  rate_limited: "요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요",
  not_configured: "서버 설정이 아직 끝나지 않았어요",
  server: "서버에 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요",
  bad_input: "입력한 값이 올바르지 않아요",
  bad_action: "서버가 아직 이 기능을 지원하지 않아요",
  changed_since: "그 사이 다른 변경이 있어 되돌릴 수 없어요",
  already_reverted: "이미 되돌린 변경이에요",
  same_method: "이미 그 방법이에요",
  not_paid: "결제가 확인된 적이 없는 주문이라 환불을 기록할 수 없어요",
  over_total: "환불 합계가 주문 합계를 넘어요",
  request_reused: "방금 같은 창에서 다른 내용이 이미 기록됐어요. 창을 닫고 환불 기록을 확인해 주세요",
  refund_limit: "이 주문에는 환불 기록을 더 넣을 수 없어요",
  no_address: "주문에 필요한 주소가 없어서 그 방법으로 바꿀 수 없어요",
  bad_qty: "주문의 수량을 읽을 수 없어요. 사장님이 직접 확인해야 해요",
  price_zero: "가격이 0인 상품이 들어 있어요",
  not_editable: "지금은 수정할 수 없는 주문이에요",
  not_cancellable: "지금은 취소할 수 없는 주문이에요",
  email_not_configured: "이메일 발송 설정(키)이 아직 서버에 없어요. 이메일은 보낼 수 없으니 “문구 복사”를 써 주세요",
  email_failed: "이메일을 보내지 못했어요 (메일 서비스 오류). 아무것도 기록되지 않았어요. 잠시 뒤 다시 시도하거나 “문구 복사”를 써 주세요",
  no_email: "이 주문에는 이메일 주소가 없어요",
  no_pdf: "보관된 PDF가 없고, 지금 주문 상태에서는 새로 만들 수 없어요",
  pdf_limit: "이 주문에는 PDF를 더 만들 수 없어요. 보관된 것을 받아 주세요",
  pdf_failed: "PDF를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요",
  not_deletable: "삭제할 수 없는 주문이에요. 입금 전에 취소된 주문만 지울 수 있어요. 보관만 해 주세요",
};

// Rows the tracking upload can skip, in words.
const SKIP_KO = {
  not_found: "일치하는 주문 없음",
  ambiguous: "같은 번호의 주문이 둘 이상",
  duplicate_row: "CSV에 같은 주문이 두 번 있음",
  not_parcel: "픽업·직접 배달 주문이라 넣지 않음 (택배만 넣어요)",
  tracking_too_long: "송장 번호가 40자보다 김",
  bad_input: "주문 번호나 송장 번호 칸이 비어 있음",
  bad_transition: "지금 주문 상태에서는 송장을 넣을 수 없음",
};
export const skipReasonKo = r => SKIP_KO[r] || ERR_KO[r] || `처리하지 못함 (${r})`;

// A server refusal (ApiError with code and detail) as one Korean sentence. out_of_stock names the short products.
export const errKo = e => {
  const code = e && e.code;
  let s = ERR_KO[code] || `처리하지 못했어요${code ? ` (${code})` : ""}`;
  const issues = code === "out_of_stock" && e.detail && Array.isArray(e.detail.issues) ? e.detail.issues : [];
  if (issues.length) s += ": " + issues.slice(0, 4).map(i => `${i.name || i.id}${i.variant ? ` (${i.variant})` : ""} 남은 ${i.available ?? 0}개 / 필요 ${i.wanted ?? "?"}개`).join(", ");
  return s;
};

export const toMs = t => {
  if (t == null || t === "") return null;
  if (typeof t === "number") return t;
  if (t instanceof Date) return t.getTime();
  if (typeof t.toMillis === "function") return t.toMillis();
  if (typeof t.seconds === "number") return t.seconds * 1000;
  if (typeof t === "string") { const n = Date.parse(t); return Number.isNaN(n) ? null : n; }
  return null;
};

export const isActive = o => !!o && ACTIVE.includes(o.status);
// The order holds its products out of the sellable stock right now.
export const holdsStock = o => isActive(o) && o.stockDeducted === true;
// Money not received yet and the stock is held for it: the order card says so. Paid orders are sold, not held.
export const isUnpaidHold = o => !!o && (o.status === "pending_payment" || o.status === "payment_submitted") && o.stockDeducted === true;
// The payment window the customer is told (server/lifecycle.js PAY_WINDOW_MS).
const PAY_WINDOW_MS = 86400000;
// The order's deadline; only an old order without one gets createdAt + the window. null = unknown.
export const payDueMs = o => {
  const d = toMs(o && o.payDeadline);
  if (d != null) return d;
  const c = toMs(o && o.createdAt);
  return c == null ? null : c + PAY_WINDOW_MS;
};
// "입금 기한 지남": the one rule for every admin screen.
export const isPayLate = (o, now) => {
  if (!o || o.status !== "pending_payment") return false;
  const d = payDueMs(o);
  return d != null && now > d;
};
// The ones the clean-up panel can cancel: late, holding stock, with a deadline on the order.
export const isOverdue = (o, now) => isPayLate(o, now) && o.stockDeducted === true && toMs(o.payDeadline) != null;
// A confirm sheet stays open while orders keep changing, so "yes" looks at the latest copy again.
const latestOf = (orders, o) => (orders || []).find(x => x._docId === o._docId);
export const stillOverdue = (orders, o, now) => isOverdue(latestOf(orders, o), now);
// One order: stop when it was unpaid at the question and no longer is (the customer announced the money meanwhile).
// An order that was already paid when the owner asked can still be cancelled.
export const stillCancellable = (orders, asked) => {
  const cur = latestOf(orders, asked);
  return !!cur && (asked.status !== "pending_payment" || cur.status === "pending_payment");
};
// Active but not known to hold stock: the owner decides (old orders have no stockDeducted at all).
export const needsCleanup = o => isActive(o) && o.stockDeducted !== true;
export const cleanupKind = o => (o.stockDeducted === false ? "no" : "unknown");
export const cleanupReason = o => {
  if (o.stockDeducted == null) return "예전 방식으로 받은 주문이라 재고가 빠졌는지 기록이 없어요";
  return o.status === "pending_payment"
    ? "재고를 잡아 두지 않은 미결제 주문이에요"
    : "입금이 진행 중인데 재고가 잡혀 있지 않아요";
};

export const ageText = (ms, now) => {
  if (ms == null) return "";
  const m = Math.max(0, Math.floor((now - ms) / 60000));
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}시간` : `${Math.floor(h / 24)}일`;
};

// Units that orders hold, per product: { [productId]: { total, flavors: { [label]: qty } } }.
export const heldByOrders = orders => {
  const out = {};
  for (const o of orders || []) {
    if (!holdsStock(o)) continue;
    for (const it of Array.isArray(o.items) ? o.items : []) {
      const id = it && (it.id || it.productId);
      const qty = Number(it && it.qty);
      if (!id || !Number.isFinite(qty) || qty <= 0) continue;
      const e = out[id] || (out[id] = { total: 0, flavors: {} });
      e.total += qty;
      if (it.variant) e.flavors[it.variant] = (e.flavors[it.variant] || 0) + qty;
    }
  }
  return out;
};

export const PAYMENT_KO = { unpaid: "미입금", submitted: "입금 알림 받음", confirmed: "입금 확인", refund_needed: "환불 필요" };
export const FULFILL_KO = { none: "준비 전", preparing: "준비중", shipped: "배송중", delivered: "배송 완료", cancelled: "취소" };
