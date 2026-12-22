import React, { useState } from "react";
import SiteCard from "./SiteCard";
import { C, BTN44 } from "./theme";
import { errKo } from "../adminOrders";
import AutoMailCard from "./AutoMail";

const row = { display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 56, padding: "0 14px", background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14, marginBottom: 8, fontWeight: 600, fontSize: 14, cursor: "pointer", fontFamily: "inherit", textAlign: "left", boxSizing: "border-box" };
export const TEST_MAIL_TO = "novomarketus@gmail.com";

// onTestMail: async, resolves when the server sent the mail, throws an ApiError otherwise.
export default function MoreView({ go, onLogout, onTestMail, orders, now }) {
  const [res, setRes] = useState(null); // { ok, text }
  const [busy, setBusy] = useState(false);
  const test = async () => {
    if (busy) return;
    setBusy(true); setRes(null);
    try { await onTestMail(); setRes({ ok: true, text: `테스트 메일을 보냈어요. ${TEST_MAIL_TO} 받은편지함(스팸함도)을 확인해 주세요.` }); }
    catch (e) { setRes({ ok: false, text: `보내지 못했어요. ${errKo(e)}` }); }
    finally { setBusy(false); }
  };
  return <div>
    <SiteCard />
    <button style={row} onClick={() => go("categories")}><span>📂</span>카테고리<span style={{ marginLeft: "auto", color: C.tLight }}>›</span></button>
    <button style={row} onClick={() => go("promos")}><span>🎟️</span>프로모션<span style={{ marginLeft: "auto", color: C.tLight }}>›</span></button>
    <AutoMailCard orders={orders} now={now} />
    <div style={{ background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14, padding: 14, marginBottom: 8 }}>
      <div style={{ fontWeight: 600, fontSize: 14, display: "flex", gap: 10 }}><span>✉️</span>이메일 발송 점검</div>
      <div style={{ fontSize: 12, color: C.tLight, margin: "6px 0 10px", lineHeight: 1.5 }}>손님 안내 이메일이 잘 나가는지 확인해요. 받는 곳은 항상 <b>{TEST_MAIL_TO}</b> 하나로 고정돼 있어요. 손님에게는 가지 않아요.</div>
      <button onClick={test} disabled={busy} style={{ ...BTN44, width: "100%", opacity: busy ? 0.6 : 1 }}>{busy ? "보내는 중…" : "테스트 메일 보내기"}</button>
      <div role={res && !res.ok ? "alert" : "status"} aria-live="polite" style={{ marginTop: res ? 10 : 0, fontSize: 13, fontWeight: 600, lineHeight: 1.5, color: res ? (res.ok ? "#1E7D46" : C.danger) : "inherit" }}>{res ? `${res.ok ? "✓" : "⚠"} ${res.text}` : ""}</div>
    </div>
    <button style={row} onClick={onLogout}><span>🚪</span>로그아웃</button>
  </div>;
}
