// The refund record on the admin screens. The owner sends the money by hand (Venmo or Zelle); this writes it down
// and can mail the customer. Everything goes through /api/admin (../../server/refunds.js).
import React, { useState, useEffect } from "react";
import { C, INP, BTN44, GHOST44 } from "./theme";
import { Sheet } from "./ui";
import { fmtOrderAt, money } from "./adminLogic";
import { errKo } from "../adminOrders";
import { adminApi } from "../api";
import { SendButton, mailLine } from "./AutoMail";
import { autoMailState } from "../autoMailRules";
import { REFUND_METHODS, REFUND_REASONS, REFUND_NOTE_MAX, METHOD_LABEL, reasonText, allRefunds, refundedTotal, refundableLeft, wasPaid, cents } from "../refunds";

const REASON_KO = { shipping: "배송비", soldout: "품절 상품", cancel: "주문 취소", other: "기타 (직접 입력)" };
const lbl = { fontSize: 11, fontWeight: 700, color: C.tLight, margin: "10px 0 6px", letterSpacing: ".03em" };
const alertText = { fontSize: 13, fontWeight: 600, color: C.danger, lineHeight: 1.5, marginTop: 8 };
const pick = on => ({ ...GHOST44, flex: 1, padding: "0 8px", whiteSpace: "nowrap", ...(on ? { background: C.primary, border: `1px solid ${C.primary}`, color: "#FFF" } : {}) });
// One id for this window: a double tap or a retry after a lost answer records one refund.
const newId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `r-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

// init: { amount?, reason?, skip? } — skip is the label of the way out when the window opened by itself.
export function RefundSheet({ order: o, init, onClose, onDone, wide }) {
  const left = refundableLeft(o);
  const [requestId] = useState(newId);
  const [amount, setAmount] = useState(init.amount ? init.amount.toFixed(2) : "");
  const [method, setMethod] = useState(o.paymentMethod === "venmo" ? "venmo" : "zelle");
  const [reason, setReason] = useState(init.reason || (o.status === "cancelled" ? "cancel" : ""));
  const [note, setNote] = useState("");
  const [mail, setMail] = useState(true);
  const [off, setOff] = useState(false); // automatic mails are switched off
  const [step, setStep] = useState("form"); // form | confirm
  const [preview, setPreview] = useState(null); // { subject, text }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    adminApi("mailSettings").then(s => { if (live && !s.enabled) setOff(true); }, () => {});
    return () => { live = false; };
  }, []);

  const value = Number(amount);
  const amountOk = /^\d+(\.\d{1,2})?$/.test(amount.trim()) && value > 0 && cents(value) <= cents(left);
  const ready = amountOk && !!reason && (reason !== "other" || !!note.trim());
  const willMail = mail && !!o.email && !off;
  const fields = { orderId: o._docId, amount: value, method, reason, ...(reason === "other" ? { note } : {}) };

  const next = async () => {
    setErr(""); setPreview(null); setStep("confirm");
    if (!willMail) return;
    try { setPreview(await adminApi("refundPreview", fields)); }
    catch (e) { setErr(errKo(e)); }
  };
  const save = async () => {
    if (busy) return;
    setBusy(true); setErr("");
    try {
      await adminApi("refund", { ...fields, requestId, sendMail: willMail });
      onDone(`${o.orderNum}: 환불 ${money(value)} 기록했어요`);
    } catch (e) { setErr(errKo(e)); setBusy(false); }
  };

  return <Sheet onClose={onClose} label="환불 기록" wide={wide}>
    <h3 style={{ margin: "0 0 4px", fontSize: 17 }}>{step === "form" ? "환불했어요" : "이대로 기록할까요?"}</h3>
    <div style={{ fontSize: 13, color: C.tLight, lineHeight: 1.5 }}>{o.orderNum} · {o.customer && o.customer.name}. 돈은 Venmo·Zelle로 직접 보내 주세요. 여기서는 기록하고 알리기만 해요.</div>
    {step === "form" && <>
      <div style={lbl}>금액 (남은 환불 가능 {money(left)})</div>
      <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" aria-label="환불 금액" style={{ ...INP, minHeight: 48, fontSize: 18 }} />
      {amount !== "" && !amountOk && <div style={alertText}>0보다 크고 {money(left)} 이하인 금액을 넣어 주세요 (센트까지).</div>}
      <div style={lbl}>보낸 방법</div>
      <div style={{ display: "flex", gap: 6 }}>{REFUND_METHODS.map(m => <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)} style={pick(method === m)}>{METHOD_LABEL[m]}</button>)}</div>
      <div style={lbl}>이유</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>{REFUND_REASONS.map(r => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} style={pick(reason === r)}>{REASON_KO[r]}</button>)}</div>
      {reason === "other" && <>
        <input value={note} onChange={e => setNote(e.target.value)} maxLength={REFUND_NOTE_MAX} placeholder="이유를 적어 주세요" aria-label="환불 이유" style={{ ...INP, minHeight: 48, fontSize: 16, marginTop: 8 }} />
        <div style={{ fontSize: 12, color: C.tLight, marginTop: 3 }}>적은 글은 손님 메일에 그대로 들어가요. {note.length}/{REFUND_NOTE_MAX}</div>
      </>}
      <div style={{ marginTop: 10 }}>
        {!o.email ? <div style={{ fontSize: 13, color: C.tLight }}>이메일이 없는 주문이라 메일은 안 가요.</div>
          : off ? <div style={{ fontSize: 13, color: C.tLight }}>자동 메일이 꺼져 있어 이메일은 안 가요.</div>
            : <label style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44, cursor: "pointer", fontWeight: 600, fontSize: 14 }}>
              <input type="checkbox" checked={mail} onChange={e => setMail(e.target.checked)} style={{ width: 22, height: 22, flex: "none", accentColor: C.primary }} />
              손님에게 이메일로 알리기
            </label>}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button type="button" onClick={onClose} style={{ ...GHOST44, flex: 1 }}>{init.skip || "닫기"}</button>
        <button type="button" onClick={next} disabled={!ready} style={{ ...BTN44, flex: 1.4, opacity: ready ? 1 : 0.45 }}>다음</button>
      </div>
    </>}
    {step === "confirm" && <>
      <div style={{ background: C.bg, borderRadius: 12, padding: "12px 14px", fontSize: 15, lineHeight: 1.6, marginTop: 10 }}>
        <b style={{ fontSize: 20 }}>{money(value)}</b> · {METHOD_LABEL[method]}<br />{reasonText({ reason, note: note.trim() }, "ko")}
      </div>
      {willMail ? <>
        <div style={lbl}>손님에게 나갈 메일</div>
        {!preview && !err && <div role="status" style={{ fontSize: 13, color: C.tLight }}>불러오는 중…</div>}
        {preview && <div style={{ background: C.bg, borderRadius: 12, padding: "12px 14px", fontSize: 13, lineHeight: 1.6, overflowWrap: "anywhere" }}>
          <div style={{ fontWeight: 700, paddingBottom: 8, marginBottom: 8, borderBottom: `1px solid ${C.border}` }}>{preview.subject}</div>
          <div style={{ whiteSpace: "pre-wrap" }}>{preview.text}</div>
        </div>}
      </> : <div style={{ fontSize: 13, color: C.tLight, marginTop: 8 }}>이메일은 보내지 않아요.</div>}
      {err && <div role="alert" style={alertText}>⚠ {err}</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button type="button" onClick={() => { setStep("form"); setErr(""); }} disabled={busy} style={{ ...GHOST44, flex: 1 }}>뒤로</button>
        <button type="button" onClick={save} disabled={busy || (willMail && !preview)} style={{ ...BTN44, flex: 1.4, opacity: busy || (willMail && !preview) ? 0.6 : 1 }}>{busy ? "처리 중…" : "환불 기록하기"}</button>
      </div>
    </>}
  </Sheet>;
}

// In the order's detail: the records, their mails, and the button.
export function RefundSection({ o, now, a }) {
  const list = allRefunds(o);
  const canAdd = wasPaid(o) && refundableLeft(o) > 0;
  if (!canAdd && !list.length) return null;
  const cancel = r => {
    const mailed = autoMailState(o, "refund", now, r.id) === "sent";
    a.ask({
      title: "환불 기록을 취소할까요?",
      body: `${o.orderNum} · ${money(r.amount)} ${METHOD_LABEL[r.method]}. 기록만 취소하고 돈은 움직이지 않아요. 메일도 나가지 않아요.${mailed ? " 이 환불 메일은 이미 손님에게 갔어요. 메일은 되돌릴 수 없으니 필요하면 직접 알려 주세요." : ""}`,
      ok: "기록 취소", cancel: "닫기", danger: true,
      onOk: () => a.cancelRefund(o, r.id),
    });
  };
  return <div>
    <div style={{ ...lbl, margin: "0 0 6px" }}>환불{refundedTotal(o) > 0 ? ` · 합계 ${money(refundedTotal(o))}` : ""}</div>
    {list.length > 0 && <div style={{ background: "#F8F9FA", borderRadius: 10, padding: "4px 12px", fontSize: 13, marginBottom: canAdd ? 8 : 0 }}>
      {list.map((r, i) => {
        const gone = r.canceledAt != null;
        const state = gone ? null : autoMailState(o, "refund", now, r.id);
        return <div key={r.id} style={{ display: "grid", gap: 6, padding: "8px 0", borderTop: i ? `1px solid ${C.border}` : "none" }}>
          <div style={{ lineHeight: 1.5, overflowWrap: "anywhere", color: gone ? C.tLight : C.text }}>
            <b style={{ textDecoration: gone ? "line-through" : "none" }}>{money(r.amount)}</b> · {METHOD_LABEL[r.method]} · {reasonText(r, "ko")} · {fmtOrderAt(r.at, now)}
            {gone && <> · 기록 취소됨 {fmtOrderAt(r.canceledAt, now)}</>}
          </div>
          {!gone && o.email && <>
            {mailLine("refund", state, o.autoMail?.[`refund_${r.id}`]?.at, now)}
            {state !== "sent" && <SendButton key={r.id} order={o} type="refund" refundId={r.id} again={!!state} sending={state === "sending"} />}
          </>}
          {!gone && <button type="button" onClick={() => cancel(r)} style={{ ...GHOST44, justifySelf: "start" }}>기록 취소</button>}
        </div>;
      })}
    </div>}
    {canAdd && <button type="button" onClick={() => a.openRefund(o, {})} style={{ ...GHOST44, width: "100%" }}>💸 환불했어요</button>}
  </div>;
}
