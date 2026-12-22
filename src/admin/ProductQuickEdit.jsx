import React, { useState, useEffect } from "react";
import { C, INP, BTN44 } from "./theme";
import { quickEdit, hasOptions } from "./productEdit";

const lbl = { fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 3, display: "block" };

// One number with its own save button. The button appears when the typed value differs; Enter saves, Esc puts the old value back.
function Field({ label, value, placeholder, decimal, onSave }) {
  const [text, setText] = useState(value);
  const [error, setError] = useState("");
  useEffect(() => { setText(value); setError(""); }, [value]);
  const dirty = text !== value;
  const submit = () => { if (!dirty) return; const msg = onSave(text); if (msg === "same") { setText(value); setError(""); } else setError(msg || ""); };
  return <div style={{ flex: "1 1 120px", minWidth: 0 }}>
    <label style={lbl}>{label}</label>
    <div style={{ display: "flex", gap: 4 }}>
      <input value={text} placeholder={placeholder} inputMode={decimal ? "decimal" : "numeric"} aria-label={label} aria-invalid={!!error}
        onChange={e => { setText(e.target.value); setError(""); }}
        onKeyDown={e => { if (e.key === "Enter") submit(); if (e.key === "Escape") { setText(value); setError(""); } }}
        style={{ ...INP, minHeight: 44, fontSize: 16, fontWeight: 700, padding: "0 10px", minWidth: 0, borderColor: error ? C.danger : dirty ? C.accent : C.border }} />
      {dirty && <button type="button" onClick={submit} style={{ ...BTN44, padding: "0 12px", flex: "none" }}>저장</button>}
    </div>
    {error && <div role="alert" style={{ fontSize: 12, color: C.danger, fontWeight: 600, marginTop: 3, lineHeight: 1.4 }}>{error}</div>}
  </div>;
}

const Mark = ({ mark }) => <span aria-live="polite" style={{ fontSize: 12, fontWeight: 600, color: mark === "err" ? C.danger : mark === "saved" ? "#1E7D46" : C.tLight }}>
  {mark === "saving" ? "저장 중…" : mark === "saved" ? "저장됨 ✓" : mark === "err" ? "저장하지 못했어요" : ""}
</span>;

// Price, sale price, on-sale switch and stock, edited right in the product list. Every save asks first and shows the old value.
// save(p, patch) = productSave; onStock(pid, target, variant) = the same stock path as the stock screen.
export default function ProductQuickEdit({ p, ask, save, saveMark, onStock, stockMarks, onDragLock }) {
  const options = hasOptions(p);
  const on = p.active !== false;
  const confirm = (field, input, variant) => {
    const r = quickEdit(p, field, input, variant);
    if (r.same) return "same";
    if (r.error) return r.error;
    ask({
      title: "이렇게 바꿀까요?", big: <b>{r.line}</b>, body: r.warn, ok: "네, 저장", cancel: "그만두기", color: C.primary,
      // Not awaited: the row itself shows saving / saved / failed.
      onOk: () => { if (field === "stock") onStock(p.id, r.stock, variant); else save(p, r.patch); },
    });
    return "";
  };
  const stockMark = variant => stockMarks[`${p.id}\u0000${variant ?? ""}`];
  const price = String(Number(p.price) || 0);
  const salePrice = p.sale && Number(p.salePrice) > 0 ? String(Number(p.salePrice)) : "";
  const lock = v => onDragLock && onDragLock(v);
  return <div onMouseEnter={() => lock(true)} onMouseLeave={e => { if (!e.currentTarget.contains(document.activeElement)) lock(false); }}
    onFocus={() => lock(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) lock(false); }} onTouchStart={e => e.stopPropagation()} onTouchEnd={e => e.stopPropagation()}
    style={{ borderTop: `1px solid ${C.border}`, marginTop: 10, paddingTop: 10, cursor: "default", userSelect: "text" }}>
    {options
      ? <div style={{ fontSize: 12, color: C.tLight, marginBottom: 8 }}>옵션 상품이라 가격은 ‘수정’에서 바꿔요.</div>
      : <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <Field label="가격 ($)" value={price} decimal onSave={v => confirm("price", v)} />
        <Field label="세일가 (비우면 세일 끔)" value={salePrice} placeholder="세일 안 함" decimal onSave={v => confirm("salePrice", v)} />
        <Field label="재고" value={String(Number(p.stock) || 0)} onSave={v => confirm("stock", v)} />
      </div>}
    {options && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
      {p.variants.filter(v => v.label).map(v => <Field key={v.label} label={`재고 · ${v.label}`} value={String(Number(v.stock) || 0)} onSave={x => confirm("stock", x, v.label)} />)}
    </div>}
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button type="button" role="switch" aria-checked={on} aria-label="판매 중" onClick={() => confirm("active", !on)}
        style={{ display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44, padding: "0 4px", border: "none", background: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700, color: on ? C.primary : C.tLight }}>
        <span aria-hidden="true" style={{ width: 44, height: 26, borderRadius: 13, background: on ? C.primary : "#C5CBD6", position: "relative", flex: "none" }}><span style={{ position: "absolute", top: 3, left: on ? 21 : 3, width: 20, height: 20, borderRadius: "50%", background: "#FFF" }} /></span>
        {on ? "판매 중" : "판매 안 함"}
      </button>
      <Mark mark={saveMark} />
      <Mark mark={options ? p.variants.map(v => stockMark(v.label)).find(Boolean) : stockMark(null)} />
    </div>
  </div>;
}
