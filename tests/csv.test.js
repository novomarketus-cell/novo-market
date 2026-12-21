import { test } from "node:test";
import assert from "node:assert/strict";
import { csvCell, csvRow, SHIPPING_HEAD, shippingRow, shippingCsv } from "../src/csv.js";

test("plain text and numbers are written as they are", () => {
  assert.equal(csvCell("Kim"), "Kim");
  assert.equal(csvCell(12.5), "12.5");
  assert.equal(csvCell(0), "0");
});

test("null and undefined are empty", () => {
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
});

test("commas, quotes and line breaks are quoted, quotes doubled", () => {
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("line1\nline2"), '"line1\nline2"');
  assert.equal(csvCell("a\r\nb"), '"a\r\nb"');
});

test("a cell that a spreadsheet would run as a formula gets a leading apostrophe", () => {
  for (const s of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "\tTAB", "\rCR"]) {
    assert.ok(csvCell(s).replace(/^"/, "").startsWith("'"), s);
  }
  assert.equal(csvCell("=HYPERLINK(\"x\",\"y\")"), '"\'=HYPERLINK(""x"",""y"")"');
  assert.equal(csvCell("=1,2"), "\"'=1,2\"");
});

test("a negative number is a number, not a formula", () => {
  assert.equal(csvCell(-5), "-5");
});

test("a dash or equals sign in the middle is left alone", () => {
  assert.equal(csvCell("a-b=c"), "a-b=c");
});

test("csvRow joins cells with commas", () => {
  assert.equal(csvRow(["A", "b,c", null, 3]), 'A,"b,c",,3');
});

test("the shipping CSV keeps every old column where it was and puts Address 2 last", () => {
  const old = ["Order Number", "Order Code", "Name", "Email", "Instagram", "Address", "City", "State", "ZIP", "Phone", "Items", "Total", "Delivery", "Gate Code"];
  assert.deepEqual(SHIPPING_HEAD.slice(0, old.length), old);
  assert.equal(SHIPPING_HEAD[old.length], "Address 2");
  assert.equal(SHIPPING_HEAD.length, old.length + 1);
});

test("the shipping CSV puts addr2 in the Address 2 column, and an order without it gets an empty cell", () => {
  const o = { orderNum: "N-1", code: "N-1", email: "a@b.co", phone: "(714) 555-0100", total: 49, items: [{ name: "Puff", qty: 2 }], deliveryMethod: "delivery",
    customer: { name: "JANE", address: "1 MAIN ST", addr2: "APT 204", city: "IRVINE", state: "CA", zip: "92618", gateCode: "" } };
  const [head, a, b] = shippingCsv([o, { ...o, customer: { ...o.customer, addr2: undefined } }]).split("\n");
  assert.equal(head.split(",").pop(), "Address 2");
  assert.equal(a.split(",").pop(), "APT 204");
  assert.equal(a.split(",")[5], "1 MAIN ST"); // Address is still the sixth column
  assert.equal(b.split(",").length, head.split(",").length); // same number of cells, last one empty
  assert.equal(b.split(",").pop(), "");
  assert.equal(shippingRow({ orderNum: "N-2" }).length, SHIPPING_HEAD.length); // an old order with almost nothing in it
  assert.equal(shippingCsv([{ ...o, customer: { ...o.customer, addr2: "=1+1" } }]).split("\n")[1].split(",").pop(), "'=1+1"); // a spreadsheet formula is defused
});
