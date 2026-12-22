// Automatic customer mails on the admin screens: the on/off switch, the preview, the list of mails that did not
// go out, and the send button on an order. Everything goes through /api/admin (../../server/autoMail.js);
// what was sent or failed arrives with the orders themselves (order.autoMail).
import React, { useState, useEffect, useCallback } from "react";
import { C, BTN44, GHOST44 } from "./theme";
import { Pill, LatePill, Sheet, useWide } from "./ui";
import { fmtOrderAt } from "./adminLogic";
import { errKo } from "../adminOrders";
import { adminApi } from "../api";
import { AUTO_TYPES, autoMailRows, autoMailProblems, autoMailState, recordKey } from "../autoMailRules";

const TYPE_KO = { order: "주문서", receipt: "영수증", shipped: "발송 알림", notFound: "입금 미확인", methodChanged: "방법 변경", refund: "환불" };
const BUTTON_KO = { order: "주문서 메일", receipt: "영수증 메일", shipped: "발송 메일", notFound: "입금 확인 요청 메일", methodChanged: "받는 방법 변경 메일", refund: "환불 메일" };
const STATE_KO = { failed: "자동 메일 실패", limit: "보내지 못함(한도)" };
const ERR = {
  already_sent: "이미 보낸 메일이에요",
  in_progress: "지금 보내는 중이에요. 2분 뒤에 다시 확인해 주세요",
  email_failed: "이메일을 보내지 못했어요 (메일 서비스 오류). 잠시 뒤 다시 시도해 주세요",
  email_not_configured: "이메일 발송 설정(키)이 서버에 없어요",
  rate_limited: "하루에 보낼 수 있는 메일 수를 다 썼어요. 내일 다시 보내 주세요",
};
const mailErr = e => ERR[e && e.code] || errKo(e);

const box = { background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14, padding: 14, marginBottom: 8 };
const alertText = { fontSize: 13, fontWeight: 600, color: C.danger, lineHeight: 1.5 };

// Sending mail cannot be taken back: the first tap asks, the second sends.
// While a send runs the order's record says "sending": the button has to stay mounted through it (sending), or a
// failure would come back to a fresh button and its reason would be lost.
export function SendButton({ order, type, refundId, again, sending, onStart, onSent }) {
  const [step, setStep] = useState("idle"); // idle | confirm | busy | done
  const [err, setErr] = useState("");
  const tap = async () => {
    if (step === "idle") { setErr(""); setStep("confirm"); return; }
    if (step !== "confirm") return;
    setStep("busy");
    if (onStart) onStart();
    try {
      const r = await adminApi("resendMail", { orderId: order._docId, type, ...(refundId ? { refundId } : {}) });
      setStep("done");
      if (onSent) onSent(order, type, r);
    } catch (e) { setErr(mailErr(e)); setStep("idle"); }
  };
  const busy = step === "busy" || (step === "idle" && !!sending);
  const label = busy ? "보내는 중…" : step === "done" ? "보냈어요 ✓" : step === "confirm" ? "네, 손님에게 보내기" : `✉️ ${BUTTON_KO[type]} ${again ? "다시 " : ""}보내기`;
  return <div style={{ display: "grid", gap: 6 }}>
    <div style={{ display: "flex", gap: 8 }}>
      <button onClick={tap} disabled={busy || step === "done"} style={{ ...(step === "confirm" ? { ...BTN44, background: "#B26A00" } : GHOST44), flex: 1, opacity: busy ? 0.6 : 1 }}>{label}</button>
      {step === "confirm" && <button onClick={() => setStep("idle")} style={GHOST44}>취소</button>}
    </div>
    {err && <div role="alert" style={alertText}>⚠ {err}</div>}
  </div>;
}

// The box in the "payment not found" and "change the method" questions. It writes the choice into opt.sendMail; the server checks the
// switch and the limits again.
export function MailOption({ order, opt, label = "손님에게 이메일도 보내요" }) {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false); // automatic mails are switched off
  useEffect(() => {
    let live = true;
    adminApi("mailSettings").then(s => { if (live && !s.enabled) setOff(true); }, () => {});
    return () => { live = false; };
  }, []);
  if (!order.email) return <div style={{ fontSize: 13, color: C.tLight }}>이메일이 없는 주문이라 메일은 안 가요.</div>;
  if (off) return <div style={{ fontSize: 13, color: C.tLight }}>자동 메일이 꺼져 있어 이메일은 안 가요.</div>;
  return <label style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44, cursor: "pointer", fontWeight: 600, fontSize: 14 }}>
    <input type="checkbox" checked={on} onChange={e => { setOn(e.target.checked); opt.sendMail = e.target.checked; }} style={{ width: 22, height: 22, flex: "none", accentColor: C.primary }} />
    {label}
  </label>;
}

// On the order card in the list.
export function AutoMailPill({ o, now }) {
  const states = [...new Set(autoMailProblems(o, now).map(p => p.state))];
  return states.map(s => <LatePill key={s}>✉️ {STATE_KO[s]}</LatePill>);
}

// One mail's record in words.
export function mailLine(type, state, at, now) {
  const name = BUTTON_KO[type];
  if (state === "sent") return <span>✓ {name} 보냄 · {fmtOrderAt(at, now) || "시각 모름"}</span>;
  if (state === "sending") return <span>⏳ {name} 보내는 중…</span>;
  if (state) return <span style={{ color: C.danger, fontWeight: 600 }}>⚠️ {name} · {STATE_KO[state]}</span>;
  return <span style={{ color: C.tLight }}>{name} · 보낸 기록 없음</span>;
}

// In the order's detail.
export function AutoMailRows({ o, now }) {
  const rows = autoMailRows(o, now);
  if (!rows.length) return null;
  return <div>
    <div style={{ fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 6, letterSpacing: ".03em" }}>자동 메일</div>
    <div style={{ background: "#F8F9FA", borderRadius: 10, padding: "8px 12px", fontSize: 13, display: "grid", gap: 8 }}>
      {rows.map(r => <div key={r.type} style={{ display: "grid", gap: 6 }}>
        {mailLine(r.type, r.state, r.at, now)}
        {(r.canSend || r.state === "sending") && <SendButton key={`${o._docId}-${r.type}`} order={o} type={r.type} again={!!r.state} sending={r.state === "sending"} />}
      </div>)}
    </div>
  </div>;
}

function Seg({ items, value, onChange, label }) {
  return <div role="group" aria-label={label} style={{ display: "flex", background: "#E4E7EC", borderRadius: 12, padding: 3, gap: 3, marginBottom: 8 }}>
    {items.map(([k, l]) => <button key={k} aria-pressed={value === k} onClick={() => onChange(k)} style={{ flex: 1, minHeight: 44, borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 600, fontSize: 13, fontFamily: "inherit", background: value === k ? "#FFF" : "none", color: value === k ? C.text : C.tLight }}>{l}</button>)}
  </div>;
}

function Preview({ onClose }) {
  const wide = useWide();
  const [type, setType] = useState("order");
  const [lang, setLang] = useState("ko");
  const [method, setMethod] = useState("delivery");
  const [res, setRes] = useState(null); // { subject, text } | { error }
  const changing = type === "methodChanged";
  const hasPickup = changing || type === "order" || type === "receipt";
  // The drop-off is only a choice for the change mail: leaving that type falls back to the parcel.
  const shown = method === "irvine" && !changing ? "delivery" : method;
  useEffect(() => {
    let live = true;
    setRes(null);
    adminApi("mailPreview", { type, lang, method: hasPickup ? shown : "delivery" })
      .then(r => { if (live) setRes(r); }, e => { if (live) setRes({ error: mailErr(e) }); });
    return () => { live = false; };
  }, [type, lang, shown, hasPickup]);
  return <Sheet onClose={onClose} label="자동 메일 문구 미리보기" wide={wide}>
    <h3 style={{ margin: "0 0 10px", fontSize: 17 }}>문구 미리보기</h3>
    <Seg label="메일 종류" items={AUTO_TYPES.map(t => [t, TYPE_KO[t]])} value={type} onChange={setType} />
    <Seg label="언어" items={[["ko", "한국어"], ["en", "English"]]} value={lang} onChange={setLang} />
    {hasPickup && <Seg label="받는 방법" items={[["delivery", "📦 택배"], ...(changing ? [["irvine", "🏠 직접 배달"]] : []), ["buena_park", "🏪 픽업"]]} value={shown} onChange={setMethod} />}
    <div style={{ fontSize: 12, color: C.tLight, margin: "0 2px 8px" }}>가짜 표본 주문으로 만든 글이에요. 아무에게도 보내지 않아요.</div>
    {!res && <div role="status" style={{ fontSize: 13, color: C.tLight, padding: 12 }}>불러오는 중…</div>}
    {res && res.error && <div role="alert" style={alertText}>⚠ {res.error}</div>}
    {res && !res.error && <div style={{ background: C.bg, borderRadius: 12, padding: "12px 14px", fontSize: 14, lineHeight: 1.6, overflowWrap: "anywhere" }}>
      <div style={{ fontWeight: 700, paddingBottom: 8, marginBottom: 8, borderBottom: `1px solid ${C.border}` }}>{res.subject}</div>
      <div style={{ whiteSpace: "pre-wrap" }}>{res.text}</div>
    </div>}
    <button onClick={onClose} style={{ ...GHOST44, width: "100%", marginTop: 12 }}>닫기</button>
  </Sheet>;
}

// The card on the More screen.
export default function AutoMailCard({ orders, now }) {
  const [settings, setSettings] = useState(null); // { enabled, ready }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [preview, setPreview] = useState(false);
  const [done, setDone] = useState("");
  const load = useCallback(() => {
    setErr("");
    adminApi("mailSettings").then(setSettings, e => setErr(mailErr(e)));
  }, []);
  useEffect(load, [load]);
  const close = useCallback(() => setPreview(false), []);
  const toggle = async () => {
    if (busy || !settings) return;
    setBusy(true); setErr("");
    try { const r = await adminApi("setMailSettings", { enabled: !settings.enabled }); setSettings(s => ({ ...s, enabled: r.enabled })); }
    catch (e) { setErr(mailErr(e)); }
    finally { setBusy(false); }
  };
  // Rows sent from this list stay until they are sent: during the send the order's record is not a "problem".
  const [started, setStarted] = useState({}); // "orderId-recordKey" -> the state the row showed when it was tapped
  const problems = (orders || []).flatMap(o => {
    const failing = autoMailProblems(o, now);
    const all = [...AUTO_TYPES.map(type => ({ type })), ...(o.refunds || []).map(r => ({ type: "refund", refundId: r.id }))];
    return all.map(({ type, refundId }) => {
      const key = `${o._docId}-${recordKey(type, refundId)}`;
      const found = failing.find(p => p.type === type && p.refundId === refundId);
      const kept = started[key];
      if (found) return { o, type, refundId, key, state: found.state };
      return kept && autoMailState(o, type, now, refundId) !== "sent" ? { o, type, refundId, key, state: kept } : null;
    }).filter(Boolean);
  });
  const on = !!(settings && settings.enabled);
  return <div style={box}>
    <div style={{ fontWeight: 600, fontSize: 14, display: "flex", gap: 10, alignItems: "center" }}><span>📨</span>손님 자동 메일
      <span style={{ marginLeft: "auto" }}>{settings && <Pill bg={on ? "#E8F0EB" : "#EEF0F3"} fg={on ? "#1E7D46" : "#6B7587"}>{on ? "켜짐" : "꺼짐"}</Pill>}</span>
    </div>
    <div style={{ fontSize: 12, color: C.tLight, margin: "6px 0 10px", lineHeight: 1.6 }}>주문하면 주문서, 결제를 확인하면 영수증, 택배를 발송 처리하면(송장 번호가 있을 때) 발송 알림, ‘입금을 못 찾았어요’를 누르면 입금 확인 요청, 받는 방법을 바꾸면 변경 안내, 환불을 기록하면 환불 안내가 자동으로 가요. 송장 번호를 나중에 넣은 주문은 주문 상세에서 보내 주세요.</div>
    {settings && !settings.ready && <div role="alert" style={{ ...alertText, marginBottom: 8 }}>⚠ 이메일 발송 설정(키)이 서버에 없어서 지금은 메일이 나가지 않아요.</div>}
    <div style={{ display: "flex", gap: 8 }}>
      <button role="switch" aria-checked={on} aria-label="자동 메일" onClick={toggle} disabled={busy || !settings} style={{ ...(on ? GHOST44 : BTN44), flex: 1, opacity: busy || !settings ? 0.6 : 1 }}>{!settings ? "불러오는 중…" : busy ? "바꾸는 중…" : on ? "자동 메일 끄기" : "자동 메일 켜기"}</button>
      <button onClick={() => setPreview(true)} style={{ ...GHOST44, flex: 1 }}>문구 미리보기</button>
    </div>
    {err && <div role="alert" style={{ ...alertText, marginTop: 8 }}>⚠ {err} <button onClick={load} style={{ ...GHOST44, marginLeft: 6 }}>다시 불러오기</button></div>}
    <div style={{ marginTop: 14, fontSize: 13, fontWeight: 700 }}>보내지 못한 메일 {problems.length > 0 && <span style={{ color: C.danger }}>{problems.length}</span>}</div>
    {done && <div role="status" style={{ fontSize: 13, fontWeight: 600, color: "#1E7D46", marginTop: 6 }}>✓ {done}</div>}
    {problems.length === 0 && <div style={{ fontSize: 12, color: C.tLight, marginTop: 4 }}>없어요.</div>}
    {problems.map(({ o, type, refundId, key, state }) => <div key={key} style={{ borderTop: `1px solid ${C.border}`, padding: "10px 0 2px", marginTop: 8, display: "grid", gap: 6 }}>
      <div style={{ fontSize: 13, lineHeight: 1.5, overflowWrap: "anywhere" }}>
        <b>{(o.customer && o.customer.name) || "(이름 없음)"}</b> · {o.orderNum}
        <div style={{ color: C.danger, fontWeight: 600 }}>⚠️ {TYPE_KO[type]} · {STATE_KO[state]}</div>
      </div>
      <SendButton order={o} type={type} refundId={refundId} again sending={autoMailState(o, type, now, refundId) === "sending"}
        onStart={() => { setDone(""); setStarted(s => ({ ...s, [key]: state })); }}
        onSent={() => setDone(`${o.orderNum} ${BUTTON_KO[type]}을 보냈어요`)} />
    </div>)}
    {preview && <Preview onClose={close} />}
  </div>;
}
