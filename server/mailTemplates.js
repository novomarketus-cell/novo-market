// The plain-text words of the automatic customer mails (order, receipt, shipped, payment not found, method changed, refund), Korean or English.
// The order mail can be caused by anyone, to any address: nothing a customer typed freely goes into any of them
// (no name, address, sender name, Instagram ID, coupon code). Item names come from the product documents
// (computeTotals), the order number and link from the server. Pure: no Firebase, no network.
import { trackUrl } from "../src/autoMailRules.js";
import { originalMethod, fulfillMethodOf } from "../src/fulfill.js";
import { METHOD_LABEL, reasonText } from "../src/refunds.js";

const SITE = "https://www.novomarket.us"; // never the request's Host header
// Same values as the order page (src/order-view.jsx) and the customer page's bpAddr / bpHours.
export const VENMO = "@novo_market";
export const ZELLE = "949-330-9090";
export const PICKUP_ADDRESS = "6905 Oslo Circle, Ste I, Buena Park, CA 90621";
export const PICKUP_HOURS = { ko: "월–금 9AM–5PM, 토 8AM–4PM", en: "Mon–Fri 9AM–5PM, Sat 8AM–4PM" };

export const oneLine = s => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 120);
export const money = n => `$${(Number(n) || 0).toFixed(2)}`;

const partsFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" });
const KO_DOW = { Sun: "일", Mon: "월", Tue: "화", Wed: "수", Thu: "목", Fri: "금", Sat: "토" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const pacificTime = (ms, en) => {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  const h = Number(p.hour) % 24;
  const clock = `${h % 12 || 12}:${p.minute}`;
  return en
    ? `${p.weekday}, ${MONTHS[Number(p.month) - 1]} ${p.day}, ${clock} ${h < 12 ? "AM" : "PM"} PT`
    : `${p.month}월 ${p.day}일(${KO_DOW[p.weekday]}) ${h < 12 ? "오전" : "오후"} ${clock} PT`;
};

export const dayOnly = (ms, en) => {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return en ? `${MONTHS[Number(p.month) - 1]} ${p.day}` : `${p.month}월 ${p.day}일`;
};

const itemLines = o => (Array.isArray(o.items) ? o.items : [])
  .map(it => `- ${oneLine(it.name)} × ${Number(it.qty) || 0} — ${money((Number(it.price) || 0) * (Number(it.qty) || 0))}`);

const amountLines = (o, en) => [
  `${en ? "Subtotal" : "상품 금액"}: ${money(o.subtotal)}`,
  Number(o.discount) > 0 ? `${en ? "Discount" : "할인"}: -${money(o.discount)}` : null,
  originalMethod(o) === "delivery" ? `${en ? "Shipping" : "배송비"}: ${Number(o.shipping) > 0 ? money(o.shipping) : en ? "Free" : "무료"}` : null,
  `${en ? "Total" : "합계"}: ${money(o.total)}`,
];

const pickupLines = en => [`${en ? "Pickup" : "픽업 장소"}: ${PICKUP_ADDRESS}`, `${en ? "Hours" : "영업시간"}: ${PICKUP_HOURS[en ? "en" : "ko"]}`];
// Said only to the customer whose order it is: the drop-off is not advertised anywhere.
export const dropOffLine = en => (en ? "We will bring it to you ourselves." : "저희가 직접 가져다드려요.");
// All an Irvine pickup is told until the owner decides (same words as the customer page).
export const pickupLaterLine = en => (en ? "We'll tell you the place and time after you order." : "장소와 시간은 주문 후 알려드려요.");

const linkLine = (o, en) => (o.token ? `${en ? "View your order" : "주문 보기"}: ${SITE}/o/${o.token}` : null);
const signOff = en => [en ? "Questions? Just reply to this email." : "궁금한 점은 이 메일에 답장해 주세요.", "NOVO MARKET"];

const BUILD = {
  order: (o, en, id) => ({
    subject: en ? `[NOVO MARKET] We got your order ${id}` : `[NOVO MARKET] 주문 ${id} 주문서`,
    blocks: [
      [en ? "Thank you! We got your order." : "주문이 접수됐어요. 감사합니다.", `${en ? "Order number" : "주문번호"}: ${id}`],
      [...itemLines(o)],
      amountLines(o, en),
      [
        en ? "Please send your payment by Venmo or Zelle" : "아래 계정으로 송금해 주세요",
        `Venmo ${VENMO}`,
        `Zelle ${ZELLE}`,
        en ? `Put your order number ${id} in the memo. We don't take cash.` : `메모에 주문번호 ${id} 를 적어 주세요. 현금은 받지 않아요.`,
        o.payDeadline ? `${en ? "Pay by" : "입금 기한"}: ${pacificTime(o.payDeadline, en)}` : null,
      ],
      [
        o.token ? (en ? "After you send it, tap \"I sent it\" on your order page to let us know." : "송금하신 뒤 아래 주문 페이지에서 \"송금했어요\" 버튼을 눌러 알려 주세요.") : null,
        linkLine(o, en),
      ],
    ],
  }),
  receipt: (o, en, id) => {
    const method = fulfillMethodOf(o);
    const waiting = o.status !== "shipped" && o.status !== "delivered";
    return {
      subject: en ? `[NOVO MARKET] Payment received for order ${id}` : `[NOVO MARKET] 주문 ${id} 입금 확인`,
      blocks: [
        [en ? "We received your payment. Thank you!" : "입금이 확인됐어요. 감사합니다.", `${en ? "Order number" : "주문번호"}: ${id}`],
        [...itemLines(o)],
        amountLines(o, en),
        method === "delivery" && waiting
          ? [en ? "We ship by Ground 1 to 2 days after payment is confirmed, and we will send you the tracking number." : "입금 확인 후 1~2일 안에 Ground 로 발송하고 송장번호를 안내해 드려요."]
          : method === "buena_park"
            ? pickupLines(en)
            : method === "irvine" && waiting
              ? [dropOffLine(en)]
              : method === "irvine_pickup" && waiting
                ? [pickupLaterLine(en)]
                : [],
        [linkLine(o, en)],
      ],
    };
  },
  shipped: (o, en, id) => {
    const num = oneLine(o.trackingNum);
    return {
      subject: en ? `[NOVO MARKET] Order ${id} has shipped` : `[NOVO MARKET] 주문 ${id} 발송 알림`,
      blocks: [
        [en ? "Your order has shipped." : "주문하신 상품을 발송했어요.", `${en ? "Order number" : "주문번호"}: ${id}`],
        [`${en ? "Tracking number" : "송장번호"}: ${num}`, `${en ? "Track it" : "배송 조회"}: ${trackUrl(num)}`],
        [linkLine(o, en)],
      ],
    };
  },
  // The owner changed how the order is handed over. No date or arrival time, and no amounts.
  methodChanged: (o, en, id) => {
    const method = fulfillMethodOf(o);
    // The customer picked "Irvine pickup" and the shop now brings it: this goes to that customer only.
    if (method === "irvine" && originalMethod(o) === "irvine_pickup") {
      return {
        subject: en ? `[NOVO MARKET] We'll bring order ${id} to you` : `[NOVO MARKET] 주문 ${id}, 저희가 가져다드릴게요`,
        blocks: [
          [en ? "We'll bring your order to you." : "저희가 가져다드릴게요.", `${en ? "Order number" : "주문번호"}: ${id}`],
          [en ? "We'll come to the address you gave us, and tell you the time separately." : "적어 주신 주소로 갈게요. 시간은 따로 알려드릴게요."],
          [linkLine(o, en)],
        ],
      };
    }
    return {
      subject: en ? `[NOVO MARKET] How you will get order ${id} has changed` : `[NOVO MARKET] 주문 ${id} 받는 방법이 바뀌었어요`,
      blocks: [
        [en ? "We changed how you will get your order." : "주문하신 상품을 받는 방법이 바뀌었어요.", `${en ? "Order number" : "주문번호"}: ${id}`],
        method === "buena_park"
          ? [en ? "Please pick it up in Buena Park." : "부에나파크에서 픽업해 주세요.", ...pickupLines(en)]
          : method === "irvine"
            ? [dropOffLine(en)]
            : method === "irvine_pickup"
              ? [en ? "Irvine pickup." : "얼바인 픽업이에요.", pickupLaterLine(en)]
              : [en ? "We will send it by parcel, and give you the tracking number once it ships." : "택배로 보내 드려요. 발송하면 송장번호를 안내해 드려요."],
        [linkLine(o, en)],
      ],
    };
  },
  // Money the owner sent back by hand. The reason may be the owner's own words (never the customer's).
  refund: (o, en, id, r) => ({
    subject: en ? `[NOVO MARKET] Refund for order ${id}` : `[NOVO MARKET] 주문 ${id} 환불 안내`,
    blocks: [
      [en ? "We sent you a refund." : "환불해 드렸어요.", `${en ? "Order number" : "주문번호"}: ${id}`],
      [
        `${en ? "Amount" : "환불 금액"}: ${money(r.amount)}`,
        `${en ? "Sent by" : "방법"}: ${METHOD_LABEL[r.method]}`,
        `${en ? "Reason" : "이유"}: ${oneLine(reasonText(r, o.lang))}`,
        `${en ? "Date" : "날짜"}: ${dayOnly(r.at, en)}`,
      ],
      [linkLine(o, en)],
    ],
  }),
  // The owner did not find the payment. Worded so that nobody is blamed, and so that nobody pays twice.
  notFound: (o, en, id) => ({
    subject: en ? `[NOVO MARKET] Checking your payment for order ${id}` : `[NOVO MARKET] 주문 ${id} 입금 확인 부탁드려요`,
    blocks: [
      [
        en ? "We haven't found your payment yet. Could you take a quick look?" : "입금을 아직 찾지 못했어요. 번거로우시겠지만 한 번만 확인해 주세요.",
        `${en ? "Order number" : "주문번호"}: ${id}`,
        `${en ? "Amount" : "금액"}: ${money(o.total)}`,
      ],
      [
        en ? "Please check:" : "확인해 주세요",
        `- ${en ? "Sent to" : "받는 계정"}: Venmo ${VENMO} ${en ? "or" : "또는"} Zelle ${ZELLE}`,
        `- ${en ? "Amount" : "보낸 금액"}: ${money(o.total)}`,
        en ? `- Order number ${id} in the memo` : `- 메모에 주문번호 ${id}`,
      ],
      [
        o.payDeadline ? `${en ? "New payment deadline" : "새 입금 기한"}: ${pacificTime(o.payDeadline, en)}` : null,
        en
          ? "Already sent it? Please don't send it again. Just reply to this email with the name on your Venmo or Zelle and we'll look for it."
          : "이미 보내셨다면 다시 보내지 마시고, 이 메일에 Venmo·Zelle에 표시되는 이름을 답장해 주세요. 찾아볼게요.",
        o.token ? (en ? "If you haven't sent it yet, tap \"I sent it\" on your order page after you do." : "아직 보내기 전이라면, 송금하신 뒤 주문 페이지에서 \"송금했어요\" 버튼을 눌러 주세요.") : null,
        linkLine(o, en),
      ],
    ],
  }),
};

// order: a plain order (times in ms); refund: the record a "refund" mail is about. -> { subject, text }
export const autoMailContent = (type, order, refund) => {
  const en = order.lang === "en";
  const { subject, blocks } = BUILD[type](order, en, oneLine(order.orderNum), refund);
  const text = [...blocks, signOff(en)]
    .map(lines => lines.filter(Boolean).join("\n"))
    .filter(Boolean)
    .join("\n\n");
  return { subject, text };
};

// A made-up order for the admin's preview.
export const sampleOrder = ({ type, lang, method = "delivery", now }) => {
  const en = lang === "en";
  const shipping = method === "delivery" ? 9 : 0;
  // A method change is shown on an order that was first placed another way. "bring" is the preview's name for an
  // Irvine pickup the shop decided to bring.
  const bring = method === "bring";
  const ordered = bring ? "irvine_pickup" : type !== "methodChanged" || method === "irvine_pickup" ? method : method === "delivery" ? "irvine" : "delivery";
  return {
    orderNum: "NM-0000", token: "sample-preview", lang: en ? "en" : "ko", deliveryMethod: ordered, fulfillMethod: bring ? "irvine" : method,
    status: type === "order" || type === "notFound" ? "pending_payment" : type === "shipped" ? "shipped" : "confirmed",
    items: [
      { name: en ? "Baby Noodles" : "아이국수", price: 8.5, qty: 2 },
      { name: en ? "Carrot Sweet Potato" : "당근구마", price: 10, qty: 1 },
    ],
    subtotal: 27, discount: 0, shipping, total: 27 + shipping,
    payDeadline: now + 86400000, trackingNum: "1Z999AA10123456784",
  };
};
