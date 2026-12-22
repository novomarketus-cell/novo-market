import { fulfillMethodOf } from "./fulfill.js";

// One CSV cell. A cell a spreadsheet could run as a formula (starts with = + - @ tab or CR) gets a leading
// apostrophe; a real number (even a negative one) is left as it is. Cells with commas, quotes or line breaks are quoted.
export const csvCell = v => {
  if (v == null) return "";
  let s = String(v);
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csvRow = cells => cells.map(csvCell).join(",");

// The shipping CSV the admin downloads for the shipping program. New columns go at the end so the existing column
// positions never move ("Address 2" holds the optional apt / suite / unit line, empty for older orders).
export const SHIPPING_HEAD = ["Order Number", "Order Code", "Name", "Email", "Instagram", "Address", "City", "State", "ZIP", "Phone", "Items", "Total", "Delivery", "Gate Code", "Address 2"];
export const shippingRow = o => [
  o.orderNum, o.code, o.customer?.name, o.email, o.igHandle, o.customer?.address, o.customer?.city, o.customer?.state, o.customer?.zip, o.phone,
  (o.items || []).map(i => `${i.name} x${i.qty}`).join("; "), (o.total || 0).toFixed(2), fulfillMethodOf(o), o.customer?.gateCode, o.customer?.addr2,
];
export const shippingCsv = orders => [csvRow(SHIPPING_HEAD), ...orders.map(o => csvRow(shippingRow(o)))].join("\n");
