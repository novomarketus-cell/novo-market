// Money the shop sent back. The owner sends it by hand (Venmo or Zelle); order.refunds only records it:
//   [{ id, amount, method: "venmo"|"zelle", reason: "shipping"|"soldout"|"cancel"|"other", note?, at, canceledAt? }]
// A cancelled record stays as a trace. Amounts, stock and status of the order never change.
// Pure and shared. Everything that reads the list (screens, mails, sales, receipts) goes through here.
import { originalMethod, fulfillMethodOf } from "./fulfill.js";

export const REFUND_METHODS = ["venmo", "zelle"];
export const REFUND_REASONS = ["shipping", "soldout", "cancel", "other"];
export const REFUND_NOTE_MAX = 100;
export const MAX_REFUNDS = 50;
export const METHOD_LABEL = { venmo: "Venmo", zelle: "Zelle" };
export const REASON_LABEL = {
  ko: { shipping: "배송비", soldout: "품절 상품", cancel: "주문 취소" },
  en: { shipping: "Shipping fee", soldout: "Sold-out item", cancel: "Order cancelled" },
};
export const reasonText = (refund, lang) => (refund.reason === "other" ? refund.note || "" : REASON_LABEL[lang === "en" ? "en" : "ko"][refund.reason] || "");

export const cents = n => Math.round((Number(n) || 0) * 100);
export const allRefunds = o => (Array.isArray(o?.refunds) ? o.refunds : []);
export const activeRefunds = o => allRefunds(o).filter(r => r && r.canceledAt == null);
const sumCents = list => list.reduce((s, r) => s + cents(r.amount), 0);
export const refundedTotal = o => sumCents(activeRefunds(o)) / 100;
export const refundableLeft = o => Math.max(0, cents(o?.total) - sumCents(activeRefunds(o))) / 100;

// Whether the payment was ever confirmed. A cancel turns "confirmed" into "refund_needed" (server/lifecycle.js);
// an order without the field is judged by its status.
export const wasPaid = o => (o?.paymentStatus
  ? o.paymentStatus === "confirmed" || o.paymentStatus === "refund_needed"
  : ["confirmed", "preparing", "shipped", "delivered"].includes(o?.status));

// The shipping the customer paid and does not get any more, not yet given back. 0 when there is nothing to suggest.
export const shippingRefundSuggestion = o => {
  if (originalMethod(o) !== "delivery" || fulfillMethodOf(o) === "delivery" || !wasPaid(o)) return 0;
  const given = sumCents(activeRefunds(o).filter(r => r.reason === "shipping"));
  return Math.max(0, Math.min(cents(o.shipping) - given, cents(refundableLeft(o)))) / 100;
};
