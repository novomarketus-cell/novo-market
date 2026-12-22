import React, { useState, useEffect, useRef } from "react";
import { C, BTN44, GHOST44, PILL, INP } from "./theme";
import { noticeText, SHIP_REASONS, orderLang, money, lastNotice, noticeLine } from "./adminLogic";
import { errKo } from "../adminOrders";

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

// Top and height of the visible part of the screen (the phone keyboard covers the rest; a fixed box does not know).
export function useVisibleBox() {
  const get = () => {
    const v = typeof window !== "undefined" && window.visualViewport;
    // pinch zoom also shrinks it: then keep the whole screen
    return v && v.scale <= 1.01 ? { top: v.offsetTop, height: v.height } : { top: 0, height: "100%" };
  };
  const [box, setBox] = useState(get);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const on = () => setBox(get());
    v.addEventListener("resize", on);
    v.addEventListener("scroll", on);
    return () => { v.removeEventListener("resize", on); v.removeEventListener("scroll", on); };
  }, []);
  return box;
}

export const Pill = ({ status, children, bg, fg }) => {
  const p = PILL[status] || {};
  return <span style={{ display: "inline-flex", alignItems: "center", height: 22, padding: "0 9px", borderRadius: 11, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap", background: bg || p.bg, color: fg || p.fg, textDecoration: status === "cancelled" ? "line-through" : "none" }}>{children || p.label}</span>;
};
export const LatePill = ({ children }) => <Pill bg={C.dLight} fg={C.danger}>{children}</Pill>;

// The segmented switch used on every screen. items = [[key, label]]; more than four go into rows of three.
export function Segmented({ items, value, onChange, label, style }) {
  const layout = items.length > 4 ? { display: "grid", gridTemplateColumns: "repeat(3, 1fr)" } : { display: "flex" };
  return <div role="group" aria-label={label} style={{ ...layout, background: "#E4E7EC", borderRadius: 12, padding: 3, gap: 3, ...style }}>
    {items.map(([k, l]) => <button key={String(k)} type="button" aria-pressed={value === k} onClick={() => onChange(k)} style={{ flex: 1, minWidth: 0, minHeight: 44, padding: "0 4px", borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 600, fontSize: 13, fontFamily: "inherit", whiteSpace: "nowrap", background: value === k ? "#FFF" : "none", color: value === k ? C.text : C.tLight, boxShadow: value === k ? "0 1px 3px rgba(0,0,0,.1)" : "none" }}>{l}</button>)}
  </div>;
}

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
  const running = useRef(false); // two taps can arrive before the button is disabled
  // onOk may return { keep: true } after it swapped in the next question (the second "really delete?" step): then the sheet stays open.
  const go = async () => { if (running.current) return; running.current = true; setBusy(true); let keep = false; try { const r = await ask.onOk(); keep = !!(r && r.keep); } finally { running.current = false; setBusy(false); if (!keep) onClose(); } };
  return <Sheet onClose={onClose} label={ask.title} wide={wide}>
    <h3 style={{ margin: "0 0 6px", fontSize: 17 }}>{ask.title}</h3>
    {ask.body && <div style={{ fontSize: 14, color: C.tLight, lineHeight: 1.5, marginBottom: 12, whiteSpace: "pre-line" }}>{ask.body}</div>}
    {ask.big && <div style={{ background: C.bg, borderRadius: 12, padding: "12px 14px", fontSize: 15, lineHeight: 1.6, marginBottom: 12 }}>{ask.big}</div>}
    <div style={{ display: "flex", gap: 8 }}>
      <button onClick={onClose} style={{ ...GHOST44, flex: 1 }}>{ask.cancel || "아니요"}</button>
      <button onClick={go} disabled={busy} style={{ ...BTN44, flex: 1.4, background: ask.danger ? C.danger : ask.color || C.success, opacity: busy ? 0.6 : 1 }}>{busy ? "처리 중…" : ask.ok}</button>
    </div>
  </Sheet>;
}

// Customer notice: preview in the customer's language, editable. Send by email (the server sends it and records it) or copy the text
// and then record it as sent. A failed send shows the reason and records nothing. send({kind, method, body}) is async and throws an ApiError on failure.
export const NOTICE_MAX = 2000;
export function MessageSheet({ order: o, kind, onClose, send, now, wide }) {
  const pay = kind === "pay";
  const [lang, setLang] = useState(orderLang(o));
  const [reason, setReason] = useState("soon");
  const [text, setText] = useState(() => noticeText(o, kind, "soon", orderLang(o)));
  const area = useRef(null);
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [again, setAgain] = useState(false); // second tap needed when this kind was already sent
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState(null); // { method, at } only after the server said yes
  const prev = lastNotice(o, kind);
  const body = text.trim();
  const tooLong = body.length > NOTICE_MAX;
  const regen = (l, r) => { setText(noticeText(o, kind, r, l)); setCopied(false); setAgain(false); };
  const run = async method => {
    if (busy) return;
    setBusy(true); setErr("");
    try { const r = await send({ kind, method, body }); setDone({ method, at: r && r.at, unrecorded: !!(r && r.recorded === false) }); }
    catch (e) { setErr(errKo(e)); setAgain(false); }
    finally { setBusy(false); }
  };
  const email = () => { if (prev && !again) { setAgain(true); return; } run("email"); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setHint(""); setCopied(true); }
    catch { if (area.current) { area.current.focus(); area.current.select(); } setHint("복사가 막혔어요. 선택된 글을 길게 눌러 직접 복사해 주세요."); }
  };
  const seg = (k, l, on, click) => <button key={k} onClick={click} style={{ flex: 1, minHeight: 44, borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 600, fontSize: 13, fontFamily: "inherit", background: on ? "#FFF" : "none", color: on ? C.text : C.tLight, boxShadow: on ? "0 1px 3px rgba(0,0,0,.1)" : "none" }}>{l}</button>;
  const title = pay ? "입금 안내" : "발송 안내";
  if (done) return <Sheet onClose={onClose} label={title} wide={wide}>
    <div role="status" style={{ background: "#E8F0EB", borderRadius: 12, padding: 14, marginBottom: 12 }}>
      <div style={{ fontWeight: 700, fontSize: 16, color: done.unrecorded ? "#8A5300" : "#1E7D46" }}>{done.unrecorded ? "⚠️" : "✓"} {done.method === "email" ? `${title}를 이메일로 보냈어요` : `${title}를 보냄으로 기록했어요`}</div>
      <div style={{ fontSize: 13, color: C.tLight, marginTop: 4 }}>{done.method === "email" ? `받는 곳: ${o.email}. ` : "손님에게 직접 보내신 것으로 기록했어요. "}{done.unrecorded ? "다만 메일은 나갔지만 보냄 기록을 저장하지 못했어요. 주문 상세에 기록이 없을 수 있으니 같은 안내를 또 보내지 않도록 조심해 주세요." : "주문 상세에서 기록을 볼 수 있어요."}</div>
    </div>
    <button onClick={onClose} style={{ ...BTN44, width: "100%" }}>닫기</button>
  </Sheet>;
  return <Sheet onClose={onClose} label={title} wide={wide}>
    <h3 style={{ margin: "0 0 2px", fontSize: 17 }}>{pay ? "입금 안내" : "발송 안내"}</h3>
    <div style={{ fontSize: 13, color: C.tLight, marginBottom: 10 }}>{o.customer && o.customer.name} · {o.orderNum} · {money(o.total)}</div>
    {prev && <div role="status" style={{ background: "#FFF3D6", border: "1px solid #F0C96A", borderRadius: 10, padding: "8px 12px", fontSize: 13, color: "#8A5300", fontWeight: 600, marginBottom: 10, lineHeight: 1.5 }}>⚠️ 이미 보냈어요 · {noticeLine(prev, now)}<div style={{ fontWeight: 500 }}>다시 보내려면 한 번 더 확인해요.</div></div>}
    {!pay && <>
      <div style={{ fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 6 }}>안내 종류</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>{SHIP_REASONS.map(r => <button key={r.k} onClick={() => { setReason(r.k); regen(lang, r.k); }} style={{ minHeight: 44, padding: "0 14px", borderRadius: 22, border: `1px solid ${reason === r.k ? C.primary : C.border}`, background: reason === r.k ? C.pLight : "#FFF", color: reason === r.k ? C.primary : C.text, fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>{r.l}</button>)}</div>
    </>}
    <div style={{ display: "flex", background: "#E4E7EC", borderRadius: 12, padding: 3, gap: 3, marginBottom: 10 }}>
      {seg("ko", `한국어${orderLang(o) === "ko" ? " (손님 언어) ✓" : ""}`, lang === "ko", () => { setLang("ko"); regen("ko", reason); })}
      {seg("en", `English${orderLang(o) === "en" ? " (손님 언어) ✓" : ""}`, lang === "en", () => { setLang("en"); regen("en", reason); })}
    </div>
    <div style={{ fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 4 }}>미리보기 · 고칠 수 있어요</div>
    <textarea ref={area} value={text} onChange={e => { setText(e.target.value); setCopied(false); setAgain(false); }} style={{ ...INP, minHeight: 160, lineHeight: 1.5, resize: "vertical" }} />
    <div style={{ fontSize: 12, color: tooLong ? C.danger : C.tLight, margin: "6px 2px 10px", lineHeight: 1.5 }}>
      {!pay && "도착 날짜나 도착까지 걸리는 기간은 쓰지 않아요. "}
      {o.email ? <>받는 곳: ✉️ {o.email} (제목은 서버가 정해요)</> : <>이메일이 없는 주문이에요{o.igHandle ? ` · 인스타 @${o.igHandle}` : ""}{o.phone ? ` · ${o.phone}` : ""}. “문구 복사”로 문자·카톡·DM에 붙여 넣어 주세요.</>}
      {tooLong && ` 글이 너무 길어요 (${body.length}/${NOTICE_MAX}자).`}
    </div>
    {hint && <div role="alert" style={{ fontSize: 12, color: C.danger, fontWeight: 600, marginBottom: 8 }}>{hint}</div>}
    {err && <div role="alert" style={{ background: C.dLight, color: C.danger, borderRadius: 10, padding: "8px 12px", fontSize: 13, fontWeight: 600, lineHeight: 1.5, marginBottom: 10 }}>⚠ {err}</div>}
    {copied && <div role="status" style={{ background: "#E8F0EB", borderRadius: 10, padding: "8px 12px", fontSize: 13, marginBottom: 10, lineHeight: 1.5 }}>문구를 복사했어요. 손님에게 보내신 뒤 아래 “보냄으로 기록”을 눌러 주세요. (기록은 선택이에요)</div>}
    {again && o.email && <div role="alert" style={{ fontSize: 13, fontWeight: 600, color: "#8A5300", marginBottom: 10 }}>같은 안내를 한 번 더 보내요. 맞으면 “네, 다시 보내기”를 눌러 주세요.</div>}
    <div style={{ display: "grid", gap: 8 }}>
      {o.email && <button onClick={email} disabled={busy || !body || tooLong} style={{ ...BTN44, width: "100%", background: again ? "#B26A00" : C.primary, opacity: busy || !body || tooLong ? 0.55 : 1 }}>{busy ? "보내는 중…" : again ? "네, 다시 보내기" : prev ? "✉️ 다시 보내기" : "✉️ 이메일로 보내기"}</button>}
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={copy} disabled={busy} style={{ ...(o.email ? GHOST44 : BTN44), flex: 1 }}>{copied ? "복사했어요 ✓" : "문구 복사"}</button>
        {(copied || !o.email) && <button onClick={() => run("copy")} disabled={busy} style={{ ...GHOST44, flex: 1 }}>{busy ? "기록 중…" : "보냄으로 기록"}</button>}
      </div>
      <button onClick={onClose} disabled={busy} style={{ ...GHOST44, width: "100%" }}>닫기</button>
    </div>
  </Sheet>;
}
