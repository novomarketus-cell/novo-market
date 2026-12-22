import React, { useState, useEffect, useRef } from "react";
import { C, BTN44, GHOST44 } from "./theme";
import { changeLines, revertWarnings, revertErrorText } from "./productEdit";
import { fmtOrderAt } from "./adminLogic";
import { errKo } from "../adminOrders";

const card = { background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14, padding: 14, marginBottom: 8 };
const LIMIT = 50;

const Lines = ({ rows }) => <div style={{ display: "grid", gap: 4 }}>
  {rows.map(r => <div key={r.field} style={{ fontSize: 14, overflowWrap: "anywhere", lineHeight: 1.5 }}><b>{r.label}</b>: <span style={{ color: C.tLight }}>{r.before}</span> → {r.after}</div>)}
</div>;

// Change history of one product (productId) or of all products (null), newest first, with "undo" per change.
// load({ productId, limit }) and revert(changeId) are the server calls.
export default function ProductHistory({ productId, products, onBack, ask, load, revert }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState(null); // { bad, text } after an undo
  const alive = useRef(true);
  const nameById = id => { const p = products.find(x => x.id === id); return p ? p.nameKo || p.nameEn || id : null; };
  const refresh = async () => {
    setError("");
    try { const r = await load({ ...(productId ? { productId } : {}), limit: LIMIT }); if (alive.current) setRows((r && r.changes) || []); }
    catch (e) { if (alive.current) setError(errKo(e)); }
  };
  useEffect(() => { alive.current = true; refresh(); return () => { alive.current = false; }; }, [productId]); // eslint-disable-line
  const undo = c => {
    const name = nameById(c.productId) || "(없는 상품)";
    // Undo puts the "before" value back, so the lines read from the changed value to the old one.
    const back = changeLines(c.fields, nameById).map(r => ({ ...r, before: r.after, after: r.before }));
    ask({
      title: "이 변경을 되돌릴까요?", body: `${name} — 아래처럼 바뀌어요.`,
      big: <><Lines rows={back} />{revertWarnings(c.fields).map(w => <div key={w} style={{ marginTop: 8, fontSize: 13, fontWeight: 700, color: "#8A5300", lineHeight: 1.5 }}>⚠️ {w}</div>)}</>, ok: "네, 되돌리기", cancel: "그만두기", color: "#B7791F",
      onOk: async () => {
        setNote(null);
        try { await revert(c.id); setNote({ text: `${name}: 되돌렸어요` }); }
        catch (e) { setNote({ bad: true, text: `${name}: 되돌리지 못했어요. ${revertErrorText(e)}` }); }
        await refresh();
      },
    });
  };
  return <div>
    <button onClick={onBack} style={{ ...GHOST44, marginBottom: 12 }}>← 상품 목록으로</button>
    <h3 style={{ margin: "0 0 10px", fontSize: 17 }}>🕘 {productId ? `${nameById(productId) || "(없는 상품)"} 변경 기록` : "최근 상품 변경 기록"}</h3>
    {note && <div role={note.bad ? "alert" : "status"} style={{ ...card, background: note.bad ? C.dLight : "#E8F0EB", color: note.bad ? C.danger : "#1E7D46", fontWeight: 700, fontSize: 14, lineHeight: 1.5 }}>{note.bad ? "⚠" : "✓"} {note.text}</div>}
    {error && <div role="alert" style={{ ...card, background: C.dLight, color: C.danger, fontSize: 14 }}>기록을 불러오지 못했어요. {error} <button onClick={refresh} style={{ ...BTN44, marginTop: 8, display: "block" }}>다시 시도</button></div>}
    {!error && rows === null && <div style={{ color: C.tLight, padding: 24, textAlign: "center" }}>불러오는 중…</div>}
    {rows && !rows.length && <div style={{ color: C.tLight, padding: 24, textAlign: "center", fontSize: 14, lineHeight: 1.7 }}>아직 기록이 없어요.<br />가격이나 상품 정보를 바꾸면 여기에 남아요. 재고 변경은 남지 않아요.</div>}
    {(rows || []).map(c => <div key={c.id} style={{ ...card, opacity: c.revertedAt ? 0.7 : 1 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
        {!productId && <b style={{ fontSize: 15, overflowWrap: "anywhere" }}>{nameById(c.productId) || "(없는 상품)"}</b>}
        <span style={{ fontSize: 12, color: C.tLight }}>{fmtOrderAt(c.at, Date.now()) || "시각 모름"}{c.by ? ` · ${c.by}` : ""}</span>
      </div>
      {c.revertOf && <div style={{ fontSize: 12, fontWeight: 700, color: C.tLight, marginBottom: 4 }}>↩️ 되돌리기로 바뀐 기록</div>}
      <Lines rows={changeLines(c.fields, nameById)} />
      {c.revertedAt
        ? <div style={{ fontSize: 12, fontWeight: 700, color: C.tLight, marginTop: 8 }}>↩️ 되돌림 · {fmtOrderAt(c.revertedAt, Date.now())}</div>
        : <button onClick={() => undo(c)} style={{ ...GHOST44, marginTop: 8 }}>↩️ 되돌리기</button>}
    </div>)}
    {rows && rows.length >= LIMIT && <div style={{ fontSize: 12, color: C.tLight, textAlign: "center" }}>최근 {LIMIT}건만 보여요.</div>}
  </div>;
}
