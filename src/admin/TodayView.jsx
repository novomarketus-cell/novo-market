import React from "react";
import { C, BTN44 } from "./theme";
import { isShip, isCookingStatus, isPayLate, isShipLate, iPaidAtMs, lowItems, money, PAY_NAME } from "./adminLogic";
import { ageText } from "../adminOrders";

const card = { background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14 };

function Tile({ icon, label, n, alert, onClick }) {
  return <button onClick={onClick} style={{ ...card, padding: 14, textAlign: "left", minHeight: 104, display: "flex", flexDirection: "column", justifyContent: "space-between", cursor: "pointer", fontFamily: "inherit", width: "100%", borderColor: alert && n ? "#F3B8B2" : C.border, background: alert && n ? "#FFF8F7" : "#FFF" }}>
    <div style={{ fontSize: 20 }}>{icon}</div>
    <div><div style={{ fontSize: 32, fontWeight: 700, lineHeight: 1, color: n ? C.text : "#B8BFCB" }}>{n}</div><div style={{ fontSize: 13, fontWeight: 600, color: C.tLight, marginTop: 4 }}>{label}</div></div>
  </button>;
}

// props: orders, products, now, sales, go({tab, orderId, sub, low})
export default function TodayView({ orders, products, now, sales, go }) {
  const submitted = orders.filter(o => o.status === "payment_submitted").sort((a, b) => (iPaidAtMs(b) || 0) - (iPaidAtMs(a) || 0));
  const sum = submitted.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const ship = orders.filter(o => isShip(o) && isCookingStatus(o)).length;
  const pick = orders.filter(o => !isShip(o) && isCookingStatus(o)).length;
  const low = lowItems(products).length;
  const pl = orders.filter(o => isPayLate(o, now)).length;
  const sl = orders.filter(o => isShipLate(o, now)).length;
  const dateText = new Date(now).toLocaleDateString("ko-KR", { timeZone: "America/Los_Angeles", month: "long", day: "numeric", weekday: "long" });
  return <div>
    <div style={{ fontSize: 13, color: C.tLight, fontWeight: 600, margin: "0 2px 10px" }}>{dateText} (미국 서부 시간)</div>
    <div style={{ background: "#FFF3D6", border: "1.5px solid #F0C96A", borderRadius: 16, padding: 16, marginBottom: 12 }}>
      <h2 style={{ margin: 0, fontSize: 15, color: "#B26A00" }}>💸 입금 확인할 주문</h2>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 6 }}><span style={{ fontSize: 44, fontWeight: 700, lineHeight: 1 }}>{submitted.length}</span><span style={{ fontWeight: 600 }}>건{submitted.length > 0 && ` · 합계 ${money(sum)}`}</span></div>
      {!submitted.length && <div style={{ marginTop: 10, color: "#1E7D46", fontWeight: 600 }}>모두 확인했어요 🎉</div>}
      {submitted.slice(0, 3).map(o => {
        const at = iPaidAtMs(o);
        return <button key={o._docId} onClick={() => go({ tab: "submitted", orderId: o._docId })} style={{ display: "flex", alignItems: "center", gap: 10, background: "#FFF", border: "none", borderRadius: 12, padding: "10px 12px", marginTop: 8, minHeight: 56, width: "100%", textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.senderName || "(보낸 사람 없음)"} <span style={{ fontWeight: 500, color: C.tLight }}>· {PAY_NAME[o.paymentMethod] || o.paymentMethod || "-"}</span></div>
            <div style={{ fontSize: 12, color: C.tLight, marginTop: 2 }}>I Paid {at ? `${ageText(at, now)} 전` : "시각 모름"} · {o.customer && o.customer.name} {o.orderNum}</div>
          </div>
          <b style={{ fontSize: 17 }}>{money(o.total)}</b>
        </button>;
      })}
      {submitted.length > 0 && <button onClick={() => go({ tab: "submitted" })} style={{ ...BTN44, width: "100%", marginTop: 10, background: "#B26A00" }}>확인하러 가기 →</button>}
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBottom: 12 }}>
      <Tile icon="📦" label="포장·발송할 주문" n={ship} onClick={() => go({ tab: "ship" })} />
      <Tile icon="🏪" label="픽업 준비" n={pick} onClick={() => go({ tab: "pickup" })} />
      <Tile icon="⚠️" label="재고 부족·품절" n={low} alert onClick={() => go({ screen: "inventory", low: true })} />
      <Tile icon="💤" label="입금 기한 지남 (72시간)" n={pl} alert onClick={() => go({ tab: "paylate" })} />
      <Tile icon="⏰" label="발송 지연 (48시간)" n={sl} alert onClick={() => go({ tab: "shiplate" })} />
    </div>
    <button onClick={() => go({ sub: "pack", tab: "ship" })} style={{ ...card, display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 52, padding: "0 14px", fontWeight: 600, fontSize: 14, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}><span>🧾</span>포장 목록 보기<span style={{ marginLeft: "auto", color: C.tLight, fontWeight: 500 }}>{ship}건 →</span></button>
    <div style={{ fontSize: 12, fontWeight: 700, color: C.tLight, margin: "18px 2px 8px" }}>매출 (미국 서부 시간 기준)</div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 10 }}>
      <div style={{ ...card, padding: 14 }}><div style={{ fontSize: 12, color: C.tLight, fontWeight: 600 }}>오늘 · 주문 {sales.todayOrders}건</div><div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>${sales.todayRev.toFixed(0)}</div>{sales.todayRefund > 0 && <div style={{ fontSize: 11, color: C.tLight, marginTop: 2 }}>환불 ${sales.todayRefund.toFixed(2)} 뺌</div>}</div>
      <div style={{ ...card, padding: 14 }}><div style={{ fontSize: 12, color: C.tLight, fontWeight: 600 }}>최근 7일 · 주문 {sales.weekOrders}건</div><div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>${sales.weekRev.toFixed(0)}</div>{sales.weekRefund > 0 && <div style={{ fontSize: 11, color: C.tLight, marginTop: 2 }}>환불 ${sales.weekRefund.toFixed(2)} 뺌</div>}</div>
      <div style={{ ...card, padding: 14 }}><div style={{ fontSize: 12, color: C.tLight, fontWeight: 600 }}>이번 달 · 주문 {sales.monthOrders}건</div><div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>${sales.monthRev.toFixed(0)}</div>{sales.monthRefund > 0 && <div style={{ fontSize: 11, color: C.tLight, marginTop: 2 }}>환불 ${sales.monthRefund.toFixed(2)} 뺌</div>}</div>
    </div>
    <div style={{ fontSize: 11, color: C.tLight, margin: "6px 2px 0" }}>매출은 결제 확인을 기다리는 주문부터 포함하고, 입금 전·취소 주문과 환불한 금액은 빼요.</div>
  </div>;
}
