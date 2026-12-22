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
// What goes into that file: paid orders still to be handed over, and only the ones that really go as a parcel.
export const shippingOrders = orders => orders.filter(o => (o.status === "confirmed" || o.status === "preparing") && fulfillMethodOf(o) === "delivery");

// A CSV file as rows of cells. Commas, line breaks and doubled quotes inside a quoted cell stay in the cell; rows end
// with LF or CRLF; blank lines are dropped. A quote opens a cell only at its start. null when a quote never closes.
export const parseCsv = text => {
  const s = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], cell = "", quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0].trim()) rows.push(row);
    row = []; cell = "";
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && !cell.trim()) { cell = ""; quoted = true; }
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || (ch === "\r" && s[i + 1] === "\n")) { endRow(); if (ch === "\r") i++; }
    else cell += ch;
  }
  if (quoted) return null;
  if (cell || row.length) endRow();
  return rows;
};

// The rows of a tracking file (the "Order ..." column that is not the code, and the "Tracking ..." one).
// -> { rows: [{ orderNum, trackingNum }] } or { error: unreadable | empty | no_columns | no_rows }
export const trackingRows = text => {
  const lines = parseCsv(text);
  if (!lines) return { error: "unreadable" };
  if (lines.length < 2) return { error: "empty" };
  const headers = lines[0].map(h => h.trim().toLowerCase());
  const orderIdx = headers.findIndex(h => h.includes("order") && !h.includes("code"));
  const trackIdx = headers.findIndex(h => h.includes("track"));
  if (orderIdx === -1 || trackIdx === -1) return { error: "no_columns" };
  const rows = lines.slice(1)
    .map(line => ({ orderNum: (line[orderIdx] || "").trim(), trackingNum: (line[trackIdx] || "").trim() }))
    .filter(r => r.orderNum && r.trackingNum);
  return rows.length ? { rows } : { error: "no_rows" };
};
