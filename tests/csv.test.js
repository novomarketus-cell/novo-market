import { test } from "node:test";
import assert from "node:assert/strict";
import { csvCell, csvRow } from "../src/csv.js";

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
