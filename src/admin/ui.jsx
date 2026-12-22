import React, { useState, useEffect, useRef } from "react";
import { C, BTN44, GHOST44, PILL, INP } from "./theme";
import { noticeText, SHIP_REASONS, orderLang, money } from "./adminLogic";

export function useWide(min = 900) {
  const get = () => typeof window !== "undefined" && window.matchMedia ? window.matchMedia(`(min-width:${min}px)`).matches : true;
  const [wide, setWide] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width:${min}px)`);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [min]);
  return wide;
}

export const Pill = ({ status, children, bg, fg }) => {
  const p = PILL[status] || {};
  return <span style={{ display: "inline-flex", alignItems: "center", height: 22, padding: "0 9px", borderRadius: 11, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap", background: bg || p.bg, color: fg || p.fg, textDecoration: status === "cancelled" ? "line-through" : "none" }}>{children || p.label}</span>;
};
export const LatePill = ({ children }) => <Pill bg={C.dLight} fg={C.danger}>{children}</Pill>;

// A page-level sheet (never window.alert / confirm). Esc and a tap on the dark area close it.
export function Sheet({ children, onClose, label, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const k = e => { if (e.key === "Escape") onClose && onClose(); };
    window.addEventListener("keydown", k);
    const prev = document.activeElement;
    if (ref.current) ref.current.focus();
    return () => { window.removeEventListener("keydown", k); if (prev && prev.focus) prev.focus(); };
  }, [onClose]);
  return <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(20,30,40,.5)", zIndex: 1500, display: "flex", alignItems: wide ? "center" : "flex-end", justifyContent: "center" }}>
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} onClick={e => e.stopPropagation()}
      style={{ background: "#FFF", width: "100%", maxWidth: 480, maxHeight: "92vh", overflowY: "auto", borderRadius: wide ? 16 : "18px 18px 0 0", padding: "18px 16px calc(18px + env(safe-area-inset-bottom))", boxSizing: "border-box", outline: "none" }}>
      {children}
    </div>
  </div>;
}

// ask = { title, body, ok, danger, onOk, big } from the dashboard.
export function ConfirmSheet({ ask, onClose, wide }) {
  const [busy, setBusy] = useState(false);
  const go = async () => { if (busy) return; setBusy(true); try { await ask.onOk(); } finally { setBusy(false); onClose(); } };
  return <Sheet onClose={onClose} label={ask.title} wide={wide}>
    <h3 style={{ margin: "0 0 6px", fontSize: 17 }}>{ask.title}</h3>
    {ask.body && <div style={{ fontSize: 14, color: C.tLight, lineHeight: 1.5, marginBottom: 12 }}>{ask.body}</div>}
    {ask.big && <div style={{ background: C.bg, borderRadius: 12, padding: "12px 14px", fontSize: 15, lineHeight: 1.6, marginBottom: 12 }}>{ask.big}</div>}
    <div style={{ display: "flex", gap: 8 }}>
      <button onClick={onClose} style={{ ...GHOST44, flex: 1 }}>{ask.cancel || "아니요"}</button>
      <button onClick={go} disabled={busy} style={{ ...BTN44, flex: 1.4, background: ask.danger ? C.danger : ask.color || C.success, opacity: busy ? 0.6 : 1 }}>{busy ? "처리 중…" : ask.ok}</button>
    </div>
  </Sheet>;
}

// Customer notice: preview in the customer's language, editable, copy only (no email, no "sent" record).
export function MessageSheet({ order: o, kind, onClose, onCopied, wide }) {
  const pay = kind === "pay";
  const [lang, setLang] = useState(orderLang(o));
  const [reason, setReason] = useState("soon");
  const [text, setText] = useState(() => noticeText(o, kind, "soon", orderLang(o)));
  const area = useRef(null);
  const [hint, setHint] = useState("");
  const regen = (l, r) => setText(noticeText(o, kind, r, l));
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setHint(""); onCopied && onCopied(); }
    catch { if (area.current) { area.current.focus(); area.current.select(); } setHint("복사가 막혔어요. 선택된 글을 길게 눌러 직접 복사해 주세요."); }
  };
  const seg = (k, l, on, click) => <button key={k} onClick={click} style={{ flex: 1, minHeight: 44, borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 600, fontSize: 13, fontFamily: "inherit", background: on ? "#FFF" : "none", color: on ? C.text : C.tLight, boxShadow: on ? "0 1px 3px rgba(0,0,0,.1)" : "none" }}>{l}</button>;
  return <Sheet onClose={onClose} label={pay ? "입금 안내" : "발송 안내"} wide={wide}>
    <h3 style={{ margin: "0 0 2px", fontSize: 17 }}>{pay ? "입금 안내 문구" : "발송 안내 문구"}</h3>
    <div style={{ fontSize: 13, color: C.tLight, marginBottom: 10 }}>{o.customer && o.customer.name} · {o.orderNum} · {money(o.total)}</div>
    {!pay && <>
      <div style={{ fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 6 }}>안내 종류</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>{SHIP_REASONS.map(r => <button key={r.k} onClick={() => { setReason(r.k); regen(lang, r.k); }} style={{ minHeight: 44, padding: "0 14px", borderRadius: 22, border: `1px solid ${reason === r.k ? C.primary : C.border}`, background: reason === r.k ? C.primary : "#FFF", color: reason === r.k ? "#FFF" : C.tLight, fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>{r.l}</button>)}</div>
    </>}
    <div style={{ display: "flex", background: "#E4E7EC", borderRadius: 12, padding: 3, gap: 3, marginBottom: 10 }}>
      {seg("ko", `한국어${orderLang(o) === "ko" ? " (손님 언어) ✓" : ""}`, lang === "ko", () => { setLang("ko"); regen("ko", reason); })}
      {seg("en", `English${orderLang(o) === "en" ? " (손님 언어) ✓" : ""}`, lang === "en", () => { setLang("en"); regen("en", reason); })}
    </div>
    <div style={{ fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 4 }}>미리보기 · 고칠 수 있어요</div>
    <textarea ref={area} value={text} onChange={e => setText(e.target.value)} style={{ ...INP, minHeight: 160, fontSize: 14, lineHeight: 1.5, resize: "vertical" }} />
    <div style={{ fontSize: 12, color: C.tLight, margin: "6px 2px 10px", lineHeight: 1.5 }}>
      {!pay && "도착 날짜나 도착까지 걸리는 기간은 쓰지 않아요. "}
      {o.email ? `이메일: ${o.email}` : "이메일이 없는 주문이에요."}{o.igHandle ? ` · 인스타 @${o.igHandle}` : ""}{o.phone ? ` · ${o.phone}` : ""} — “문구 복사”로 문자·카톡·DM에 붙여 넣어 주세요. (이메일 자동 발송은 아직 없어요)
    </div>
    {hint && <div role="alert" style={{ fontSize: 12, color: C.danger, fontWeight: 600, marginBottom: 8 }}>{hint}</div>}
    <div style={{ display: "flex", gap: 8 }}>
      <button onClick={onClose} style={{ ...GHOST44, flex: 1 }}>닫기</button>
      <button onClick={copy} style={{ ...BTN44, flex: 1.4 }}>문구 복사</button>
    </div>
  </Sheet>;
}
