import React from "react";
import { C } from "./theme";

const row = { display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 56, padding: "0 14px", background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14, marginBottom: 8, fontWeight: 600, fontSize: 14, cursor: "pointer", fontFamily: "inherit", textAlign: "left", boxSizing: "border-box" };
export default function MoreView({ go, onLogout }) {
  return <div>
    <button style={row} onClick={() => go("categories")}><span>📂</span>카테고리<span style={{ marginLeft: "auto", color: C.tLight }}>›</span></button>
    <button style={row} onClick={() => go("promos")}><span>🎟️</span>프로모션<span style={{ marginLeft: "auto", color: C.tLight }}>›</span></button>
    <button style={row} onClick={onLogout}><span>🚪</span>로그아웃</button>
  </div>;
}
