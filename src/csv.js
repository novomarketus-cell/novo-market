// One CSV cell. A cell a spreadsheet could run as a formula (starts with = + - @ tab or CR) gets a leading
// apostrophe; a real number (even a negative one) is left as it is. Cells with commas, quotes or line breaks are quoted.
export const csvCell = v => {
  if (v == null) return "";
  let s = String(v);
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csvRow = cells => cells.map(csvCell).join(",");
