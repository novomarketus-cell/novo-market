// 더보기: is the shop open to customers? Opening (the launch) asks twice; closing again asks once.
// While closed, customers only see "곧 오픈합니다"; the admin still sees and orders on the shop (server check in api/order.js).
import React, { useState, useEffect } from "react";
import { C, BTN44, GHOST44 } from "./theme";
import { ConfirmSheet, useWide } from "./ui";
import { errKo } from "../adminOrders";
import { adminSiteStatus, adminSetSite } from "../api";

// A tap this soon after the second question appeared is the double tap that answered the first one.
const DOUBLE_TAP_MS = 700;

export default function SiteCard() {
  const wide = useWide();
  const [open, setOpen] = useState(null); // null until the server has answered
  const [err, setErr] = useState("");
  const [ask, setAsk] = useState(null);

  const load = async () => {
    setErr("");
    try { setOpen((await adminSiteStatus()).open === true); }
    catch (e) { setErr(`상태를 불러오지 못했어요. ${errKo(e)}`); }
  };
  useEffect(() => { load(); }, []);

  const change = async next => {
    setErr("");
    try { setOpen((await adminSetSite(next)).open === true); }
    catch (e) { setErr(`${next ? "열지" : "닫지"} 못했어요. ${errKo(e)}`); }
  };

  const askOpenAgain = () => {
    const shownAt = Date.now();
    setAsk({
      title: "정말 지금 열까요? (2/2)",
      body: "누르는 즉시 누구나 상품을 보고 주문할 수 있어요.",
      ok: "네, 지금 열기", cancel: "그만두기", danger: true,
      onOk: async () => {
        if (Date.now() - shownAt < DOUBLE_TAP_MS) return { keep: true };
        await change(true);
      },
    });
  };
  const askOpen = () => setAsk({
    title: "사이트를 열까요? (1/2)",
    body: "론칭이에요. 열기 전에 상품, 가격, 재고를 한 번 더 확인해 주세요.",
    ok: "계속", cancel: "그만두기", color: C.primary,
    onOk: () => { askOpenAgain(); return { keep: true }; },
  });
  const askClose = () => setAsk({
    title: "사이트를 다시 닫을까요?",
    body: "손님에게는 “곧 오픈합니다” 화면만 보여요. 이미 주문한 손님도 주문 확인 링크를 열 수 없고, 입금 확인 버튼도 누를 수 없어요.",
    ok: "다시 닫기", cancel: "그만두기", danger: true,
    onOk: () => change(false),
  });

  return <div style={{ background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14, padding: 14, marginBottom: 8 }}>
    <div style={{ fontWeight: 600, fontSize: 14, display: "flex", alignItems: "center", gap: 10 }}>
      <span>🔒</span>사이트 공개
      <span role="status" style={{ marginLeft: "auto", fontSize: 12, fontWeight: 700, padding: "4px 10px", borderRadius: 11, background: open ? C.pLight : C.wLight, color: open ? "#1E7D46" : "#8A5300" }}>
        {open === null ? (err ? "알 수 없음" : "확인 중…") : open ? "열림" : "닫힘"}
      </span>
    </div>
    <div style={{ fontSize: 12, color: C.tLight, margin: "6px 0 10px", lineHeight: 1.5 }}>
      {open ? "누구나 상품을 보고 주문할 수 있어요." : "닫혀 있으면 손님에게는 “곧 오픈합니다”만 보이고 주문할 수 없어요. 관리자로 로그인한 브라우저에서는 그대로 보고 테스트 주문을 할 수 있어요."}
    </div>
    {open === false && <button onClick={askOpen} style={{ ...BTN44, width: "100%" }}>사이트 열기(론칭)</button>}
    {open === true && <button onClick={askClose} style={{ ...GHOST44, width: "100%", color: C.danger }}>다시 닫기</button>}
    {open === null && err && <button onClick={load} style={{ ...GHOST44, width: "100%" }}>다시 불러오기</button>}
    {err && <div role="alert" style={{ marginTop: 10, fontSize: 13, fontWeight: 600, color: C.danger, lineHeight: 1.5 }}>⚠ {err}</div>}
    {ask && <ConfirmSheet ask={ask} onClose={() => setAsk(null)} wide={wide} />}
  </div>;
}
