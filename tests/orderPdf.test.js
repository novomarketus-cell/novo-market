// The order form and receipt PDFs: what goes on them (pdfModel), and that they can always be drawn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { pdfModel, makePdf, drawable } from "../server/orderPdf.js";
import { canMakePdf, pdfFileName } from "../src/orderPdfRules.js";
import { withConfirmedAt } from "../server/orderFiles.js";
import { LOGO_JPEG } from "../server/logo.js";

const NOW = Date.UTC(2026, 11, 22, 18, 0);
const FREE = ["ZZNAME", "ZZSTREET", "ZZCITY", "ZZGATE", "ZZSENDER", "zz_ig", "ZZNOTE", "ZZPHONE", "zz@example.test", "ZZCODE"];
const order = (over = {}) => ({
  orderNum: "NM-1234", lang: "ko", deliveryMethod: "delivery", status: "pending_payment",
  items: [{ id: "a", name: "아이국수", price: 8.5, qty: 2 }, { id: "b", name: "당근구마 (단호박)", price: 10, qty: 1 }],
  subtotal: 27, discount: 0, shipping: 9, total: 36, payDeadline: NOW + 86400000,
  customer: { name: "ZZNAME", address: "ZZSTREET", city: "ZZCITY", state: "CA", zip: "92618", gateCode: "ZZGATE" },
  senderName: "ZZSENDER", igHandle: "zz_ig", note: "ZZNOTE", adminNote: "ZZNOTE", phone: "ZZPHONE", email: "zz@example.test", promoCode: "ZZCODE",
  ...over,
});
const paid = over => order({ status: "confirmed", paymentStatus: "confirmed", ...over });
const all = m => JSON.stringify(m);

test("order form: number, items, amounts, accounts and deadline, and nothing the customer typed", () => {
  const m = all(pdfModel("order", order(), NOW));
  for (const w of ["주문서", "NM-1234", "아이국수", "$17.00", "$9.00", "$36.00", "@novo_market", "949-330-9090", "입금 기한", "12월 23일", "현금은 받지 않아요"]) assert.ok(m.includes(w), w);
  for (const w of FREE) assert.ok(!m.includes(w), w);
  assert.ok(!/tax|세금/i.test(m));
  const en = all(pdfModel("order", order({ lang: "en" }), NOW));
  for (const w of ["Order form", "Pay by", "Subtotal", "Total", "Made"]) assert.ok(en.includes(w), w);
});

test("receipt: name and address for a parcel; never the gate code, sender name, Instagram, phone or email", () => {
  const m = all(pdfModel("receipt", paid(), NOW));
  for (const w of ["영수증", "ZZNAME", "ZZSTREET", "ZZCITY", "92618", "$36.00"]) assert.ok(m.includes(w), w);
  for (const w of ["ZZGATE", "ZZSENDER", "zz_ig", "ZZNOTE", "ZZPHONE", "zz@example.test", "ZZCODE", "@novo_market", "환불"]) assert.ok(!m.includes(w), w);
});

test("receipt: how it is handed over follows fulfillMethod, the shipping line the ordered method", () => {
  const pickup = all(pdfModel("receipt", paid({ fulfillMethod: "buena_park" }), NOW));
  for (const w of ["6905 Oslo Circle", "배송비", "$9.00"]) assert.ok(pickup.includes(w), w);
  assert.ok(!pickup.includes("ZZSTREET"), "a pickup receipt needs no address");
  const drop = all(pdfModel("receipt", paid({ deliveryMethod: "irvine", shipping: 0, total: 27 }), NOW));
  assert.ok(drop.includes("저희가 직접 가져다드려요"));
  assert.ok(!drop.includes("배송비"));
  assert.ok(!/도착|내일|1~2일/.test(drop));
  const parcel = all(pdfModel("receipt", paid(), NOW));
  assert.ok(!parcel.includes("직접") && !parcel.includes("Oslo"));
});

test("receipt with refunds: a line each and the amount after them; cancelled records are left out", () => {
  const refunds = [
    { id: "1", amount: 9, method: "venmo", reason: "shipping", at: NOW },
    { id: "2", amount: 5, method: "zelle", reason: "other", note: "덤", at: NOW, canceledAt: NOW },
  ];
  const m = all(pdfModel("receipt", paid({ refunds }), NOW));
  for (const w of ["환불", "Venmo", "배송비", "-$9.00", "환불 후 금액", "$27.00"]) assert.ok(m.includes(w), w);
  assert.ok(!m.includes("-$5.00") && !m.includes("덤"));
  assert.ok(all(pdfModel("receipt", paid({ status: "cancelled", paymentStatus: "refund_needed" }), NOW)).includes("취소된 주문"));
});

test("which PDF can be made now", () => {
  assert.ok(canMakePdf(order(), "order"));
  for (const status of ["payment_submitted", "confirmed", "cancelled"]) assert.ok(!canMakePdf(order({ status }), "order"), status);
  assert.ok(canMakePdf(paid(), "receipt"));
  assert.ok(canMakePdf(paid({ status: "cancelled", paymentStatus: "refund_needed" }), "receipt"));
  for (const o of [order(), order({ status: "payment_submitted" }), order({ status: "cancelled" })]) assert.ok(!canMakePdf(o, "receipt"), o.status);
  assert.ok(!canMakePdf(paid(), "shipped"));
  assert.equal(pdfFileName("receipt", "NM-1234"), "NOVO-MARKET-receipt-NM-1234.pdf");
  assert.equal(pdfFileName("order", '../a"b\n'), "NOVO-MARKET-order-ab.pdf");
});

test("characters the font does not have are dropped or replaced, Korean stays", () => {
  const has = cp => cp < 0x3000 || (cp >= 0xac00 && cp <= 0xd7a3);
  assert.equal(drawable("퓨레 🍎‍🥕️ 사과\n\t맛", has), "퓨레 사과 맛");
  assert.equal(drawable("韓 국수", has), "? 국수");
  assert.equal(drawable("국수".normalize("NFD"), has), "국수");
});

test("both PDFs are drawn, small, with embedded subsets, also with odd and very many item names", async () => {
  const odd = paid({ items: [{ name: "퓨레 🍎👨‍👩‍👧 韓國 ﷽ 똠방각하 뷁", price: 1, qty: 1 }, { name: "x".repeat(300), price: 1, qty: 1 }] });
  for (const [kind, o] of [["order", order()], ["receipt", odd], ["order", order({ lang: "en" })]]) {
    const buf = await makePdf(kind, o, NOW);
    assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
    assert.ok(buf.length < 200_000, `${kind}: ${buf.length}`);
    assert.match(buf.toString("latin1"), /[A-Z]{6}\+NovoReceiptSans/);
  }
  const many = paid({ items: Array.from({ length: 100 }, (_, i) => ({ name: `상품 ${i}`, price: 1, qty: 1 })) });
  const buf = await makePdf("receipt", many, NOW);
  assert.ok(buf.toString("latin1").match(/\/Type \/Page\b/g).length >= 3);
});

test("the PDF code loads and draws where require(esm) is off (Vercel)", () => {
  const r = spawnSync(process.execPath, [
    "--no-experimental-require-module", "--input-type=module", "-e",
    `const m = await import("./server/orderPdf.js"); const b = await m.makePdf("order", { orderNum: "NM-1", items: [] }, 0); if (b.length < 500) throw new Error("empty");`,
  ], { cwd: new URL("..", import.meta.url), encoding: "utf8" });
  assert.equal(r.status, 0, (r.stderr || "").split("\n").slice(0, 6).join("\n"));
});

test("no page code imports the PDF library, and the fonts are deployed with the functions", () => {
  const dir = new URL("../src/", import.meta.url);
  for (const f of readdirSync(dir, { recursive: true }).filter(f => /\.(js|jsx)$/.test(f)))
    assert.ok(!/from\s+["'](pdfkit|fontkit)|server\/orderPdf|import\(["']pdfkit/.test(readFileSync(new URL(f, dir), "utf8")), f);
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(config.functions["api/*.js"].includeFiles, "server/fonts/**");
});

const paymentLine = o => pdfModel("receipt", o, NOW).meta.find(l => /^(결제|Payment)|입금 확인/.test(l));
const DAY = Date.UTC(2026, 11, 21, 7, 30); // Dec 20, 11:30 PM Pacific

test("receipt payment line: method and the Pacific day it was confirmed, whatever is known", () => {
  assert.equal(paymentLine(paid({ paymentMethod: "zelle", confirmedAt: DAY })), "결제: Zelle · 12월 20일 입금 확인");
  assert.equal(paymentLine(paid({ paymentMethod: "venmo", confirmedAt: DAY, lang: "en" })), "Payment: Venmo, received Dec 20");
  assert.equal(paymentLine(paid({ confirmedAt: DAY })), "12월 20일 입금 확인");
  assert.equal(paymentLine(paid({ confirmedAt: DAY, lang: "en" })), "Payment received Dec 20");
  assert.equal(paymentLine(paid({ paymentMethod: "cash" })), "결제: Cash · 입금 확인");
  assert.equal(paymentLine(paid({ paymentMethod: "zelle", lang: "en" })), "Payment: Zelle, received");
  assert.equal(paymentLine(paid()), undefined);
  assert.equal(paymentLine(paid({ paymentMethod: "something" })), undefined);
  assert.ok(!all(pdfModel("receipt", paid({ paymentMethod: "zelle", confirmedAt: DAY }), NOW)).includes("ZZSENDER"));
  assert.ok(!all(pdfModel("order", order({ paymentMethod: "zelle", confirmedAt: DAY }), NOW)).includes("입금 확인"));
});

// A stand-in for db.doc(`orders/x`).collection("events").get().
const eventsDb = get => ({ doc: () => ({ collection: () => ({ get }) }) });
const rows = list => async () => ({ docs: list.map(e => ({ data: () => e })) });

test("the confirmation day is the newest confirm or revive event; without one, or unreadable, there is none", async () => {
  const at = ms => ({ toMillis: () => ms });
  const read = get => withConfirmedAt(eventsDb(get), "x", "receipt", paid(), 50);
  const events = [{ type: "revive", at: at(3000) }, { type: "confirm", at: at(1000) }, { type: "ship", at: at(9000) }];
  assert.equal((await read(rows(events))).confirmedAt, 3000);
  assert.equal((await read(rows([{ type: "paid", at: at(1) }]))).confirmedAt, undefined);
  for (const broken of [async () => { throw new Error("down"); }, () => new Promise(() => {})]) {
    const o = await read(broken);
    assert.equal(o.orderNum, "NM-1234");
    assert.equal(o.confirmedAt, undefined);
  }
  const form = await withConfirmedAt(eventsDb(() => assert.fail("an order form needs no events")), "x", "order", order(), 50);
  assert.equal(form.confirmedAt, undefined);
});

test("the server's logo is the customer page's logo", () => {
  const page = readFileSync(new URL("../src/novo-market-v2.jsx", import.meta.url), "utf8");
  assert.equal(LOGO_JPEG, page.match(/NOVO_LOGO = "data:image\/jpeg;base64,([^"]+)"/)[1]);
});

test("both PDFs carry the logo; one that cannot be read or drawn is left out", async () => {
  const hasImage = buf => buf.toString("latin1").includes("/Subtype /Image");
  for (const [kind, o] of [["order", order()], ["receipt", paid()]]) assert.ok(hasImage(await makePdf(kind, o, NOW)), kind);
  const bad = [async () => { throw new Error("missing"); }, async () => "bm90IGFuIGltYWdl", async () => undefined];
  for (const logo of bad) {
    const buf = await makePdf("receipt", paid(), NOW, { logo });
    assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
    assert.ok(!hasImage(buf));
  }
});
