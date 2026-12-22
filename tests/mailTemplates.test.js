// The words of the three automatic mails. They must never carry anything a customer typed freely
// (name, address, sender name, Instagram ID): the order mail can be triggered by a stranger to any address.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { autoMailContent, sampleOrder } from "../server/mailTemplates.js";

const read = p => readFileSync(new URL(p, import.meta.url), "utf8");
const CUSTOMER_PAGE = read("../src/novo-market-v2.jsx");
const PAY_PAGE = read("../src/order-view.jsx");

const FREE_TEXT = ["ZZNAME", "ZZSTREET", "ZZCITY", "ZZAPT", "ZZGATE", "ZZSENDER", "ZZIG", "zz-mail@example.test", "555-0199", "ZZPROMO", "ZZNOTE"];
const order = over => ({
  orderNum: "NM-4821", token: "tok_ABC123", status: "pending_payment", deliveryMethod: "delivery", lang: "ko",
  items: [{ id: "a", name: "아이국수", price: 8.5, qty: 2 }, { id: "b", name: "덮밥 (소고기)", variant: "소고기", price: 4.5, qty: 5 }],
  subtotal: 39.5, discount: 3.95, shipping: 9, total: 44.55, promo: { code: "ZZPROMO" },
  payDeadline: Date.parse("2026-12-23T23:00:00Z"), trackingNum: "1Z999AA10123456784",
  customer: { name: "ZZNAME", address: "ZZSTREET", city: "ZZCITY", addr2: "ZZAPT", state: "CA", zip: "92618", gateCode: "ZZGATE" },
  phone: "(714) 555-0199", email: "zz-mail@example.test", igHandle: "ZZIG", senderName: "ZZSENDER", adminNote: "ZZNOTE",
  ...over,
});
const all = [];
for (const type of ["order", "receipt", "shipped", "notFound"])
  for (const lang of ["ko", "en"])
    for (const deliveryMethod of ["delivery", "buena_park", "irvine"])
      all.push({ type, lang, deliveryMethod, ...autoMailContent(type, order({ lang, deliveryMethod })) });
const pick = (type, lang, deliveryMethod = "delivery", over = {}) => autoMailContent(type, order({ lang, deliveryMethod, ...over }));

test("no mail carries the customer's free text, and none mentions Irvine delivery or the terms", () => {
  for (const m of all) {
    const s = m.subject + "\n" + m.text;
    for (const word of FREE_TEXT) assert.ok(!s.includes(word), `${m.type}/${m.lang}/${m.deliveryMethod} holds ${word}`);
    assert.ok(!/irvine|얼바인|약관|policy|terms/i.test(s), `${m.type}/${m.lang}/${m.deliveryMethod}`);
    assert.ok(s.includes("NM-4821"));
    assert.ok(m.subject.includes("NM-4821"), "order number in the subject");
    assert.ok(m.subject.startsWith("[NOVO MARKET]"));
    assert.ok(m.text.includes("https://www.novomarket.us/o/tok_ABC123"));
    assert.ok(!/undefined|NaN|null|\[object/.test(s), `${m.type}/${m.lang}/${m.deliveryMethod}: ${s}`);
  }
});

test("order mail: lines, amounts, how to pay, the deadline in Pacific time and the button's real name", () => {
  const ko = pick("order", "ko").text;
  for (const s of ["아이국수 × 2 — $17.00", "덮밥 (소고기) × 5 — $22.50", "$39.50", "-$3.95", "$9.00", "$44.55", "Venmo @novo_market", "Zelle 949-330-9090", "현금", "PT", "12월 23일", "오후 3:00", "송금했어요"])
    assert.ok(ko.includes(s), `ko order mail lacks ${s}\n${ko}`);
  const en = pick("order", "en").text;
  for (const s of ["$44.55", "Venmo @novo_market", "Zelle 949-330-9090", "Dec 23", "3:00 PM PT", "\"I sent it\"", "don't take cash"])
    assert.ok(en.includes(s), `en order mail lacks ${s}\n${en}`);
  assert.ok(!/[가-힣]/.test(en.replace(/아이국수|덮밥|소고기/g, "")), "English mail has no Korean");
  // the button names are the ones on the order page
  assert.ok(CUSTOMER_PAGE.includes('paidBtn:"송금했어요"') && CUSTOMER_PAGE.includes('paidBtn:"I sent it"'));
  assert.ok(PAY_PAGE.includes('const VENMO = "@novo_market";') && PAY_PAGE.includes('const ZELLE = "949-330-9090";'));
});

test("free shipping is said as free, pickup has no shipping line, no discount no discount line", () => {
  assert.ok(pick("order", "ko", "delivery", { shipping: 0 }).text.includes("배송비: 무료"));
  assert.ok(pick("order", "en", "delivery", { shipping: 0 }).text.includes("Shipping: Free"));
  assert.ok(!pick("order", "ko", "buena_park", { shipping: 0 }).text.includes("배송비"));
  assert.ok(!pick("order", "en", "delivery", { discount: 0 }).text.includes("Discount"));
});

test("receipt: delivery says Ground with a tracking number and no arrival promise; pickup says where and when", () => {
  const paid = { status: "confirmed" };
  const ko = pick("receipt", "ko", "delivery", paid).text;
  assert.ok(ko.includes("입금 확인 후 1~2일 안에 Ground 로 발송하고 송장번호를 안내해 드려요"), ko);
  assert.ok(ko.includes("$44.55") && ko.includes("아이국수 × 2"));
  const en = pick("receipt", "en", "delivery", paid).text;
  assert.ok(/1 to 2 days/.test(en) && /Ground/.test(en) && /tracking number/.test(en), en);
  assert.ok(!/arriv|business days|도착|배송 완료까지/i.test(ko + en));
  // an order with no delivery method (old) is a parcel
  assert.ok(pick("receipt", "ko", "", paid).text.includes("Ground"));
  // once shipped, the receipt no longer says it will ship
  assert.ok(!pick("receipt", "ko", "delivery", { status: "shipped" }).text.includes("발송하고"));
  const where = "6905 Oslo Circle, Ste I, Buena Park, CA 90621";
  for (const [lang, hours] of [["ko", "월–금 9AM–5PM, 토 8AM–4PM"], ["en", "Mon–Fri 9AM–5PM, Sat 8AM–4PM"]]) {
    const t = pick("receipt", lang, "buena_park", paid).text;
    assert.ok(t.includes(where) && t.includes(hours), t);
    assert.ok(!/Ground|준비되면|we.ll let you know|when it.s ready/i.test(t), t);
    assert.ok(CUSTOMER_PAGE.includes(`bpAddr:"${where}", bpHours:"${hours}"`), "same as the customer page");
  }
  const irvine = pick("receipt", "ko", "irvine", paid).text;
  assert.ok(!/Ground|발송|배달|픽업/.test(irvine), irvine);
});

test("shipping mail: tracking number and carrier link, no arrival date", () => {
  for (const lang of ["ko", "en"]) {
    const t = pick("shipped", lang, "delivery", { status: "shipped" }).text;
    assert.ok(t.includes("1Z999AA10123456784"));
    assert.ok(t.includes("https://www.ups.com/track?tracknum=1Z999AA10123456784"));
    assert.ok(!/arriv|도착|business days|\d+\s*(~|-|to)\s*\d+\s*(일|days)/i.test(t), t);
  }
});

test("any other language value is Korean; a missing token or deadline drops the line", () => {
  assert.ok(pick("order", "fr").text.includes("송금했어요"));
  const t = pick("order", "ko", "delivery", { token: undefined, payDeadline: null }).text;
  assert.ok(!t.includes("/o/") && !t.includes("입금 기한") && !t.includes("주문 보기"), t);
});

test("preview sample: a made-up order for each type and language", () => {
  for (const type of ["order", "receipt", "shipped", "notFound"]) for (const lang of ["ko", "en"]) {
    const m = autoMailContent(type, sampleOrder({ type, lang, now: Date.parse("2026-12-22T20:00:00Z") }));
    assert.ok(m.subject.includes("NM-0000"));
    assert.ok(m.text.includes("https://www.novomarket.us/o/"));
    assert.ok(!/undefined|NaN/.test(m.text), m.text);
  }
  assert.ok(autoMailContent("receipt", sampleOrder({ type: "receipt", lang: "ko", method: "buena_park", now: 0 })).text.includes("Oslo Circle"));
});

test("item names are kept on one line", () => {
  const t = pick("order", "ko", "delivery", { items: [{ name: "A\nB\r\nhttp://x", qty: 1, price: 1 }] }).text;
  assert.ok(t.includes("A B http://x × 1"), t);
});

test("not-found mail: amount, what to check, the new deadline, the link, and reply if already sent", () => {
  const ko = pick("notFound", "ko").text;
  for (const s of ["아직 찾지 못했어요", "NM-4821", "$44.55", "Venmo @novo_market", "Zelle 949-330-9090", "메모", "12월 23일", "PT", "https://www.novomarket.us/o/tok_ABC123", "답장", "다시 보내지"])
    assert.ok(ko.includes(s), `ko not-found mail lacks ${s}\n${ko}`);
  const en = pick("notFound", "en").text;
  for (const s of ["haven't found", "NM-4821", "$44.55", "Venmo @novo_market", "Zelle 949-330-9090", "memo", "Dec 23", "reply to this email", "don't send it again"])
    assert.ok(en.includes(s), `en not-found mail lacks ${s}\n${en}`);
  assert.ok(!/cancel|취소/i.test(ko + en), "no threat of cancellation");
});
