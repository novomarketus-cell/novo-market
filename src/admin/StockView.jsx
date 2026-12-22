import React, { useState, useEffect } from "react";
import { C, INP } from "./theme";
import { lowItems, LOW_STOCK } from "./adminLogic";

const keyOf = (pid, variant) => `${pid}\u0000${variant ?? ""}`;

function QtyInput({ value, onCommit }) {
  const [d, setD] = useState(String(value));
  useEffect(() => setD(String(value)), [value]);
  const commit = () => { const n = Math.max(0, Math.floor(Number(d) || 0)); setD(String(n)); if (n !== value) onCommit(n); };
  return <input value={d} inputMode="numeric" aria-label="재고 수량" onChange={e => setD(e.target.value.replace(/[^0-9]/g, ""))} onBlur={commit} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} style={{ ...INP, width: 56, minHeight: 44, textAlign: "center", fontSize: 20, fontWeight: 700, padding: "0 4px" }} />;
}

function StockRow({ name, sub, stock, mark, onSet, held }) {
  const cls = stock === 0 ? "out" : stock <= LOW_STOCK ? "low" : "ok";
  const pm = { width: 52, height: 52, borderRadius: 14, border: "none", fontSize: 26, fontWeight: 700, lineHeight: 1, cursor: "pointer", fontFamily: "inherit", flex: "none" };
  return <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", background: cls === "out" ? "#FFF8F7" : "#FFF", border: `1px solid ${cls === "out" ? "#F3B8B2" : cls === "low" ? "#F0C96A" : C.border}`, borderRadius: 14, marginBottom: 8, minHeight: 76 }}>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontWeight: 700, fontSize: 14, overflowWrap: "anywhere" }}>{name}</div>
      {sub && <div style={{ fontSize: 12, color: C.tLight }}>{sub}</div>}
      <div style={{ marginTop: 4, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        {cls === "out" ? <span style={{ background: C.dLight, color: C.danger, fontSize: 12, fontWeight: 700, borderRadius: 11, padding: "2px 9px" }}>품절</span> : cls === "low" ? <span style={{ background: "#FFF3D6", color: "#B26A00", fontSize: 12, fontWeight: 700, borderRadius: 11, padding: "2px 9px" }}>부족</span> : <span style={{ fontSize: 12, color: C.tLight }}>충분</span>}
        <span aria-live="polite" style={{ fontSize: 12, fontWeight: 600, color: mark === "saved" ? "#1E7D46" : C.tLight, minWidth: 60 }}>{mark === "saving" ? "저장 중…" : mark === "saved" ? "저장됨 ✓" : ""}</span>
        {held > 0 && <span style={{ fontSize: 11, color: "#B7791F" }}>🔒 주문이 잡고 있는 {held}개 (재고에서 이미 뺀 수)</span>}
      </div>
    </div>
    <button aria-label="하나 줄이기" onClick={() => onSet(stock - 1)} disabled={stock <= 0} style={{ ...pm, background: "#EEF0F3", color: C.text, opacity: stock <= 0 ? 0.4 : 1 }}>−</button>
    <QtyInput value={stock} onCommit={onSet} />
    <button aria-label="하나 늘리기" onClick={() => onSet(stock + 1)} style={{ ...pm, background: C.pLight, color: C.primary }}>+</button>
  </div>;
}

// props: products, onChange(pid, target, variant) = the existing stock handler, marks {key: "saving"|"saved"}, heldMap, low / setLow
export default function StockView({ products, onChange, marks, heldMap, low, setLow }) {
  const [q, setQ] = useState("");
  const active = products.filter(p => p.active);
  const lowCount = lowItems(products).length;
  const lowPids = new Set(lowItems(products).map(x => x.pid));
  const ql = q.trim().toLowerCase();
  const rows = active.filter(p => (!low || lowPids.has(p.id)) && (!ql || [p.nameKo, p.nameEn, p.brand].some(s => (s || "").toLowerCase().includes(ql))))
    .sort((a, b) => (typeof a.order === "number" ? a.order : 9999) - (typeof b.order === "number" ? b.order : 9999));
  const seg = (on, l, click) => <button onClick={click} style={{ flex: 1, minHeight: 44, borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 600, fontSize: 13, fontFamily: "inherit", background: on ? "#FFF" : "none", color: on ? C.text : C.tLight, boxShadow: on ? "0 1px 3px rgba(0,0,0,.1)" : "none" }}>{l}</button>;
  return <div>
    <div style={{ display: "flex", background: "#E4E7EC", borderRadius: 12, padding: 3, gap: 3, marginBottom: 10 }}>{seg(!low, `전체 ${active.length}`, () => setLow(false))}{seg(low, `부족·품절만 ${lowCount}`, () => setLow(true))}</div>
    <input value={q} onChange={e => setQ(e.target.value)} placeholder="상품명·브랜드 검색" style={{ ...INP, minHeight: 44, fontSize: 15, marginBottom: 10 }} />
    {rows.map(p => Array.isArray(p.variants) && p.variants.length
      ? <div key={p.id} style={{ marginBottom: 4 }}>
        <div style={{ fontWeight: 700, fontSize: 13, margin: "6px 2px" }}>{p.brand && <span style={{ color: C.accent, fontSize: 11, marginRight: 4 }}>{p.brand}</span>}{p.nameKo}</div>
        {p.variants.filter(v => !low || (Number(v.stock) || 0) <= LOW_STOCK).map(v => <StockRow key={v.label} name={v.label} stock={Number(v.stock) || 0} mark={marks[keyOf(p.id, v.label)]} held={heldMap[p.id]?.flavors?.[v.label] || 0} onSet={n => onChange(p.id, n, v.label)} />)}
      </div>
      : <StockRow key={p.id} name={p.nameKo || p.nameEn || p.id} sub={p.brand} stock={Number(p.stock) || 0} mark={marks[keyOf(p.id, null)]} held={heldMap[p.id]?.total || 0} onSet={n => onChange(p.id, n)} />)}
    {!rows.length && <div style={{ textAlign: "center", color: C.tLight, padding: "30px 0", fontSize: 14 }}>{low ? "재고가 부족한 상품이 없어요 👍" : "상품이 없어요"}</div>}
    <div style={{ fontSize: 12, color: C.tLight, margin: "4px 2px" }}>숫자를 바꾸면 자동으로 저장돼요. 직접 숫자를 눌러 입력하면 칸을 벗어날 때 저장돼요.</div>
  </div>;
}
