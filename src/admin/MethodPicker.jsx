// "How this order is handed over" in an order's detail: parcel, the shop's own drop-off, or pickup. Money never
// changes (../fulfill.js); the server checks the status and the address again.
import React from "react";
import { C, BTN44, GHOST44 } from "./theme";
import { MailOption } from "./AutoMail";
import { originalMethod, fulfillMethodOf, methodChanged, canChangeMethod, methodsFor, missingFor } from "../fulfill";
import { shippingRefundSuggestion } from "../refunds";
import { money } from "./adminLogic";

export const METHOD_KO = { delivery: "택배", irvine: "직접 배달", buena_park: "픽업", irvine_pickup: "얼바인 픽업" };
const TO_KO = { delivery: "택배로", irvine: "직접 배달로", buena_park: "픽업으로", irvine_pickup: "얼바인 픽업으로" };
export const METHOD_ICON = { delivery: "📦", irvine: "🏠", buena_park: "🏪", irvine_pickup: "🤝" };
const MISSING_KO = { address: "주소", city: "도시", state: "주(State)", zip: "ZIP" };
const MONEY_NOTE = "주문 금액은 그대로예요.";

export function MethodPicker({ o, a }) {
  const current = fulfillMethodOf(o);
  const can = canChangeMethod(o) && !o.archived;
  const changed = methodChanged(o);
  if (!can && !changed) return null;

  const ask = to => {
    const opt = { sendMail: true };
    const back = shippingRefundSuggestion({ ...o, fulfillMethod: to }); // paid shipping that is not used now
    // The customer picked "Irvine pickup": switching to the drop-off is telling them the shop brings it.
    const bring = to === "irvine" && originalMethod(o) === "irvine_pickup";
    a.ask({
      title: bring ? "직접 가져다드린다고 알릴까요?" : `${TO_KO[to]} 바꿀까요?`,
      body: MONEY_NOTE,
      big: <>
        <div style={{ marginBottom: 6 }}>{o.orderNum} · {METHOD_KO[current]} → <b>{METHOD_KO[to]}</b></div>
        {back > 0 && <div style={{ fontSize: 13, marginBottom: 6 }}>바꾼 뒤 배송비 {money(back)} 환불 기록 창이 열려요 (건너뛸 수 있어요).</div>}
        <MailOption order={o} opt={opt} label="손님에게 이메일로 알리기" />
      </>,
      ok: bring ? "네" : "네, 바꾸기",
      color: C.primary,
      onOk: async () => {
        const done = await a.act(o, "setMethod", `${o.orderNum} → 받는 방법: ${METHOD_KO[to]}`, { method: to, sendMail: opt.sendMail });
        if (done && back > 0) a.openRefund(o, { amount: back, reason: "shipping", skip: "건너뛰기" });
      },
    });
  };
  const methods = methodsFor(o);
  const blocked = can ? methods.filter(m => m !== current && missingFor(o, m).length) : [];

  return <div>
    <div style={{ fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 6, letterSpacing: ".03em" }}>받는 방법</div>
    {can && current === "irvine_pickup" && <button type="button" onClick={() => ask("irvine")} style={{ ...BTN44, width: "100%", marginBottom: 8 }}>🏠 직접 가져다드린다고 알리기</button>}
    {can && <div role="group" aria-label="받는 방법" style={{ display: "grid", gridTemplateColumns: `repeat(${methods.length > 3 ? 2 : methods.length}, 1fr)`, gap: 6 }}>
      {methods.map(m => {
        const on = m === current;
        const off = blocked.includes(m);
        return <button key={m} type="button" aria-pressed={on} disabled={off} onClick={on ? undefined : () => ask(m)}
          style={{ ...GHOST44, padding: "0 6px", whiteSpace: "nowrap", ...(on ? { background: C.primary, border: `1px solid ${C.primary}`, color: "#FFF" } : {}), ...(off ? { opacity: 0.4, cursor: "default" } : {}) }}>{METHOD_ICON[m]} {METHOD_KO[m]}</button>;
      })}
    </div>}
    {blocked.map(m => <div key={m} style={{ fontSize: 12, color: C.tLight, marginTop: 4, lineHeight: 1.5 }}>
      {TO_KO[m]} 바꿀 수 없어요: 이 주문에 {missingFor(o, m).map(k => MISSING_KO[k]).join("·")} 정보가 없어요.
    </div>)}
    {changed && <div style={{ background: "#FFF8E8", borderRadius: 10, padding: "8px 12px", fontSize: 13, lineHeight: 1.6, marginTop: can ? 8 : 0 }}>
      {can ? "" : <><b>실제: {METHOD_ICON[current]} {METHOD_KO[current]}</b><br /></>}
      손님이 주문한 방법: {METHOD_ICON[originalMethod(o)]} {METHOD_KO[originalMethod(o)]}<br />{MONEY_NOTE}
    </div>}
  </div>;
}
