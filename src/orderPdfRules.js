// Which PDF of an order can be made now. Pure and shared by the server and the admin page.
// A PDF that already went out by mail stays readable whatever the order's status is now.
import { wasPaid } from "./refunds.js";

export const PDF_KINDS = ["order", "receipt"]; // the order form and the receipt; also the mail types that carry one

export const canMakePdf = (order, kind) =>
  kind === "order" ? order?.status === "pending_payment" : kind === "receipt" ? wasPaid(order) : false;

export const pdfFileName = (kind, orderNum) =>
  `NOVO-MARKET-${kind}-${String(orderNum ?? "").replace(/[^A-Za-z0-9_-]/g, "")}.pdf`;
