// The order form and receipt PDFs. Server only, and loaded with import() only when a PDF is needed, so that a
// problem here never takes the order or mail code down with it (./autoMail.js).
// pdfModel() decides the words (pure); makePdf() draws them with the fonts in ./fonts (subsets are embedded).
// The order form, like the order mail, can be caused by anyone to any address: nothing the customer typed freely
// is on it. The receipt carries the name, and the address when it is needed. No tax words, no arrival promises.
import PDFDocument from "pdfkit";
import { fileURLToPath } from "node:url";
import { originalMethod, fulfillMethodOf } from "../src/fulfill.js";
import { activeRefunds, refundedTotal, reasonText, cents, METHOD_LABEL } from "../src/refunds.js";
import { VENMO, ZELLE, PICKUP_ADDRESS, PICKUP_HOURS, oneLine, money, pacificTime, dayOnly, dropOffLine, pickupLaterLine } from "./mailTemplates.js";

const FONTS = {
  regular: fileURLToPath(new URL("./fonts/NovoReceiptSans-Regular.ttf", import.meta.url)),
  bold: fileURLToPath(new URL("./fonts/NovoReceiptSans-Bold.ttf", import.meta.url)),
};
const C = { ink: "#1D1D1F", sub: "#6E6E73", line: "#D2D2D7", pri: "#2E7D45" };
const METHOD_NAME = {
  ko: { delivery: "택배", irvine: "직접 배달", buena_park: "부에나파크 픽업", irvine_pickup: "얼바인 픽업" },
  en: { delivery: "Parcel", irvine: "Drop-off by us", buena_park: "Pickup in Buena Park", irvine_pickup: "Irvine pickup" },
};

// "결제: Zelle · 12월 22일 입금 확인", with what is known; null when neither the method nor the day is.
const PAID_WITH = { ...METHOD_LABEL, cash: "Cash" };
const paymentLine = (o, en) => {
  const method = PAID_WITH[o.paymentMethod];
  const day = o.confirmedAt ? dayOnly(o.confirmedAt, en) : null;
  if (!method && !day) return null;
  if (en) return [method ? `Payment: ${method}, received` : "Payment received", day].filter(Boolean).join(" ");
  const seen = day ? `${day} 입금 확인` : "입금 확인";
  return method ? `결제: ${method} · ${seen}` : seen;
};

// -> { title, meta: [..], head: [4 column names], rows: [[name, qty, price, amount]], sums: [[label, value, strong?]], sections: [{ title, lines }] }
export const pdfModel = (kind, o, now) => {
  const en = o.lang === "en";
  const L = en ? "en" : "ko";
  const id = oneLine(o.orderNum);
  const method = fulfillMethodOf(o);
  const receipt = kind === "receipt";

  const rows = (Array.isArray(o.items) ? o.items : []).map(it => {
    const qty = Number(it.qty) || 0;
    const price = Number(it.price) || 0;
    return [String(it.name ?? ""), String(qty), money(price), money(price * qty)];
  });

  const refunds = receipt ? activeRefunds(o) : [];
  const sums = [[en ? "Subtotal" : "상품 금액", money(o.subtotal)]];
  if (Number(o.discount) > 0) sums.push([en ? "Discount" : "할인", `-${money(o.discount)}`]);
  if (originalMethod(o) === "delivery") sums.push([en ? "Shipping" : "배송비", Number(o.shipping) > 0 ? money(o.shipping) : en ? "Free" : "무료"]);
  sums.push([en ? "Total" : "합계", money(o.total), true]);
  for (const r of refunds) {
    const what = [METHOD_LABEL[r.method], dayOnly(r.at, en), oneLine(reasonText(r, o.lang))].filter(Boolean).join(", ");
    sums.push([`${en ? "Refund" : "환불"} (${what})`, `-${money(r.amount)}`]);
  }
  if (refunds.length) sums.push([en ? "Total after refunds" : "환불 후 금액", money((cents(o.total) - cents(refundedTotal(o))) / 100), true]);

  const sections = [];
  // An Irvine pickup the shop brings has no method name on it, only the sentence below.
  const how = method === "irvine" && originalMethod(o) === "irvine_pickup" ? [] : [METHOD_NAME[L][method]];
  if (method === "irvine_pickup" && o.status !== "shipped" && o.status !== "delivered") how.push(pickupLaterLine(en));
  if (method === "buena_park") how.push(PICKUP_ADDRESS, `${en ? "Hours" : "영업시간"}: ${PICKUP_HOURS[L]}`);
  if (method === "irvine") how.push(dropOffLine(en));
  if (receipt) {
    const c = o.customer || {};
    const to = [oneLine(c.name)];
    if (method !== "buena_park") to.push(oneLine(c.address), oneLine([c.city, c.state, c.zip].filter(Boolean).join(" ")));
    sections.push({ title: en ? "Customer" : "받는 분", lines: to.filter(Boolean) });
  }
  sections.push({ title: en ? "How you get it" : "받는 방법", lines: how });
  if (!receipt) {
    sections.push({
      title: en ? "How to pay" : "송금 안내",
      lines: [
        `Venmo ${VENMO}`,
        `Zelle ${ZELLE}`,
        en ? `Put your order number ${id} in the memo. We don't take cash.` : `메모에 주문번호 ${id} 를 적어 주세요. 현금은 받지 않아요.`,
        o.payDeadline ? `${en ? "Pay by" : "입금 기한"}: ${pacificTime(o.payDeadline, en)}` : null,
      ].filter(Boolean),
    });
  }

  const meta = [`${en ? "Order number" : "주문번호"}: ${id}`, `${en ? "Made" : "만든 날짜"}: ${pacificTime(now, en)}`];
  const paidLine = receipt ? paymentLine(o, en) : null;
  if (paidLine) meta.push(paidLine);
  if (receipt && o.status === "cancelled") meta.push(en ? "This order was cancelled." : "취소된 주문이에요.");
  return {
    title: receipt ? (en ? "Receipt" : "영수증") : en ? "Order form" : "주문서",
    meta,
    head: en ? ["Item", "Qty", "Price", "Amount"] : ["상품", "수량", "가격", "금액"],
    rows,
    sums,
    sections,
  };
};

// Only what the font can draw: a missing glyph would print as an empty box. Emoji and their joiners are dropped,
// other missing characters become "?". has(codePoint) asks the font.
export const drawable = (text, has) => Array.from(String(text ?? "").normalize("NFC"))
  .map(ch => {
    if (/\s|\p{Cc}/u.test(ch)) return " ";
    if (/[\p{Cf}\uFE00-\uFE0F]/u.test(ch)) return ""; // joiners and emoji variation selectors, even if "had"
    if (has(ch.codePointAt(0))) return ch;
    return /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\p{M}|\p{Cf}/u.test(ch) ? "" : "?";
  })
  .join("")
  .replace(/ {2,}/g, " ")
  .trim();

const PAGE = { size: "LETTER", margin: 54 };
const WIDTH = 612 - PAGE.margin * 2;
const BOTTOM = 792 - PAGE.margin;
const COLS = [WIDTH - 210, 40, 80, 90]; // item, qty, price, amount

// The logo is a square picture with a wide white margin; this is where the drawing sits in it (of 480 px).
const LOGO = { px: 480, left: 97, top: 68, width: 288, height: 340, box: 84 };
const loadLogo = async () => (await import("./logo.js")).LOGO_JPEG;

// -> the opened picture, or null: the PDF is then made without it.
const openLogo = async (doc, load) => {
  try { return doc.openImage(Buffer.from(await load(), "base64")); } catch (e) {
    console.error("order pdf logo:", e?.code || e?.name || typeof e);
    return null;
  }
};

const draw = (doc, m, logo) => {
  const clean = text => drawable(text, cp => doc._font.font.hasGlyphForCodePoint(cp));
  const x0 = PAGE.margin;
  let y = PAGE.margin;
  const room = h => { if (y + h > BOTTOM) { doc.addPage(); y = PAGE.margin; } };
  // cells: [text, x, width, align?]; one row as tall as its tallest cell
  const row = (cells, { font = "regular", size = 10.5, color = C.ink, gap = 4 } = {}) => {
    doc.font(font).fontSize(size).fillColor(color);
    const shown = cells.map(([t, ...rest]) => [clean(t) || " ", ...rest]);
    const h = Math.max(...shown.map(([t, , width]) => doc.heightOfString(t, { width })));
    room(h);
    for (const [t, x, width, align = "left"] of shown) doc.text(t, x, y, { width, align });
    y += h + gap;
  };
  const rule = (gap = 10) => {
    room(gap);
    doc.moveTo(x0, y).lineTo(x0 + WIDTH, y).lineWidth(0.7).strokeColor(C.line).stroke();
    y += gap;
  };
  const item = (cells, style) => {
    let x = x0;
    row(cells.map((text, i) => {
      const cell = [text, x, COLS[i] - (i === 0 ? 10 : 0), i === 0 ? "left" : "right"];
      x += COLS[i];
      return cell;
    }), style);
  };

  // The mark at the left margin with the green name beside it; without the mark, the name alone.
  const header = () => {
    const name = { font: "bold", size: 13, color: C.pri, gap: 8 };
    if (!logo) return row([["NOVO MARKET", x0, WIDTH]], name);
    const k = LOGO.box / LOGO.px;
    const [w, h] = [LOGO.width * k, LOGO.height * k];
    doc.image(logo, x0 - LOGO.left * k, y - LOGO.top * k, { width: LOGO.box });
    const top = y;
    y += (h - 16) / 2;
    row([["NOVO MARKET", x0 + w + 12, WIDTH - w - 12]], name);
    y = top + h + 16;
  };
  header();
  row([[m.title, x0, WIDTH]], { font: "bold", size: 24, gap: 8 });
  for (const line of m.meta) row([[line, x0, WIDTH]], { color: C.sub, gap: 2 });
  y += 14;
  item(m.head, { font: "bold", size: 9.5, color: C.sub });
  rule(8);
  for (const r of m.rows) item(r, { gap: 7 });
  rule(10);
  for (const [label, value, strong] of m.sums) {
    row([[label, x0 + WIDTH - 340, 240, "right"], [value, x0 + WIDTH - 90, 90, "right"]], strong ? { font: "bold", size: 13, gap: 6 } : {});
  }
  for (const s of m.sections) {
    y += 14;
    room(60);
    row([[s.title, x0, WIDTH]], { font: "bold", size: 11.5, color: C.pri });
    for (const line of s.lines) row([[line, x0, WIDTH]], { gap: 3 });
  }
  y += 18;
  rule(10);
  row([["www.novomarket.us · novomarketus@gmail.com", x0, WIDTH]], { size: 9, color: C.sub });
};

// order: a plain order (times in ms). -> Buffer
export const makePdf = async (kind, order, now, { logo = loadLogo } = {}) => {
  const m = pdfModel(kind, order, now);
  // font: null keeps pdfkit from loading its built-in Helvetica.
  const doc = new PDFDocument({ ...PAGE, font: null, info: { Title: `NOVO MARKET ${oneLine(order.orderNum)}`, Author: "NOVO MARKET", CreationDate: new Date(now) } });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on("data", c => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.registerFont("regular", FONTS.regular);
  doc.registerFont("bold", FONTS.bold);
  draw(doc, m, await openLogo(doc, logo));
  doc.end();
  return done;
};
