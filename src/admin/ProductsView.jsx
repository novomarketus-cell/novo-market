// The product tab: folded rows that open for quick edits, and an arrow mode for changing the order by touch.
import React, { useState, useEffect } from "react";
import { C, INP, BTN44, GHOST44, ICON44, DANGER44 } from "./theme";
import { Pill, Segmented } from "./ui";
import { canDeleteProduct, money } from "./adminLogic";
import { listProducts, moveItem, draftedIds, stockSummary } from "./productList";
import ProductQuickEdit from "./ProductQuickEdit";

const card = { background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14 };
const hint = { fontSize: 12, color: C.tLight, lineHeight: 1.5, padding: "8px 12px", background: "#FFF", borderRadius: 10, border: `1px dashed ${C.border}`, marginBottom: 10 };
const nameOf = p => p.nameKo || p.nameEn || p.id;
const clamp2 = { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" };

// Dragging a row is for a mouse; on a touch screen the arrow mode does the same job.
function useMouse() {
  const query = "(hover: hover) and (pointer: fine)";
  const [mouse, setMouse] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMouse(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return mouse;
}

function Thumb({ p, size }) {
  const url = p.media && p.media[0] && p.media[0].url;
  return <span style={{ width: size, height: size, borderRadius: 10, overflow: "hidden", flex: "none", background: "#F0EDE8", display: "flex", alignItems: "center", justifyContent: "center" }}>
    {url ? <img src={url} alt="" loading="lazy" draggable={false} style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : <span style={{ fontSize: size / 2 }}>{p.image || "📦"}</span>}
  </span>;
}

const Price = ({ p }) => p.sale
  ? <span><b style={{ color: C.danger }}>{money(p.salePrice)}</b> <s style={{ color: C.tLight, fontSize: 12 }}>{money(p.price)}</s></span>
  : <b>{money(p.price)}</b>;

function Stock({ p }) {
  const s = stockSummary(p);
  if (!s.total) return <b style={{ color: C.danger }}>품절</b>;
  return <span style={{ color: s.out || s.low ? "#B26A00" : C.tLight, fontWeight: s.out || s.low ? 700 : 500 }}>
    재고 {s.total}{s.options ? ` · 옵션 ${s.options}개` : ""}{s.options && s.out ? ` · 품절 ${s.out}` : ""}{s.options && s.low ? ` · 부족 ${s.low}` : ""}
  </span>;
}

function Row({ p, open, unsaved, onToggle, drag, children }) {
  const on = p.active !== false;
  return <div {...drag.props} style={{ ...card, overflow: "hidden", minWidth: 0, borderColor: drag.over ? C.accent : open ? C.primary : C.border, opacity: drag.dragging ? 0.5 : 1 }}>
    {/* a div, not a button: some browsers do not start a drag from inside a button */}
    <div role="button" tabIndex={0} data-testid="product-row" aria-expanded={open} onClick={onToggle}
      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } }}
      style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 76, padding: "10px 12px", cursor: "pointer", userSelect: "none" }}>
      <Thumb p={p} size={52} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ ...clamp2, fontSize: 14, fontWeight: 700, lineHeight: 1.35 }}>{nameOf(p)}</span>
        <span style={{ display: "flex", flexWrap: "wrap", gap: "2px 8px", marginTop: 3, fontSize: 13 }}><Price p={p} /><Stock p={p} /></span>
        {unsaved && <span style={{ display: "block", marginTop: 3, fontSize: 12, fontWeight: 700, color: "#B26A00" }}>✏️ 저장 안 한 입력이 있어요</span>}
      </span>
      <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flex: "none" }}>
        {!p.archived && <Pill bg={on ? "#E8F0EB" : "#EEF0F3"} fg={on ? "#1E7D46" : "#6B7587"}>{on ? "판매 중" : "판매 안 함"}</Pill>}
        <span aria-hidden="true" style={{ color: C.tLight, fontSize: 12 }}>{open ? "▲" : "▼"}</span>
      </span>
    </div>
    {open && <div style={{ borderTop: `1px solid ${C.border}`, padding: 12 }}>{children}</div>}
  </div>;
}

// Arrow mode: always the whole list in its saved order, so a search or another sort can never tangle it.
function ReorderList({ rows, onMove, onDone }) {
  const [moved, setMoved] = useState(null);
  const move = (from, to) => { const next = moveItem(rows.map(p => p.id), from, to); if (next) { setMoved(rows[from].id); onMove(next); } };
  const arrow = (label, glyph, disabled, click) => <button type="button" aria-label={label} disabled={disabled} onClick={click} style={{ ...ICON44, fontSize: 16, opacity: disabled ? 0.3 : 1, flex: "none" }}>{glyph}</button>;
  return <div style={{ maxWidth: 640, margin: "0 auto" }}>
    <div style={{ position: "sticky", top: 0, zIndex: 5, background: C.bg, padding: "4px 0 8px" }}>
      <button type="button" onClick={onDone} style={{ ...BTN44, width: "100%" }}>✓ 순서 바꾸기 끝내기</button>
    </div>
    <div style={hint}>전체 상품을 손님 화면 순서로 보여줘요. 누를 때마다 바로 저장돼요.<br />맨 위 · ▲ 위로 · ▼ 아래로</div>
    {rows.map((p, i) => <div key={p.id} data-testid="reorder-row" style={{ ...card, display: "flex", alignItems: "center", gap: 6, padding: "8px 8px 8px 10px", marginBottom: 6, borderColor: moved === p.id ? C.accent : C.border, background: moved === p.id ? C.aLight : "#FFF" }}>
      <span style={{ width: 22, flex: "none", fontSize: 12, fontWeight: 700, color: C.tLight, textAlign: "center" }}>{i + 1}</span>
      <Thumb p={p} size={40} />
      <span style={{ ...clamp2, flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, lineHeight: 1.35 }}>{nameOf(p)}</span>
      {arrow(`${nameOf(p)} 맨 위로`, <span style={{ fontSize: 11, fontWeight: 700 }}>맨 위</span>, i === 0, () => move(i, 0))}
      {arrow(`${nameOf(p)} 위로`, "▲", i === 0, () => move(i, i - 1))}
      {arrow(`${nameOf(p)} 아래로`, "▼", i === rows.length - 1, () => move(i, i + 1))}
    </div>)}
  </div>;
}

// view = { q, category, sort, archived, openId, reorder }; setView(patch) merges.
export default function ProductsView({ products, categories, orders, wide, view, setView, drafts, setDraft, quick, saveMarks, onReorder, onAdd, onEdit, onArchive, onDelete, onHistory }) {
  const { q, category, sort, archived, openId, reorder } = view;
  const mouse = useMouse();
  const [drag, setDrag] = useState({ from: null, over: null });
  const rows = listProducts(products, view);
  const all = listProducts(products);
  const archivedCount = products.filter(p => p.archived).length;
  const unsaved = draftedIds(drafts);
  const hidden = products.filter(p => unsaved.has(p.id) && !rows.includes(p));
  const canDrag = mouse && !archived && sort === "order" && !q && category === "all";

  if (reorder) return <ReorderList rows={all} onMove={onReorder} onDone={() => setView({ reorder: false })} />;

  const drop = to => {
    const next = moveItem(rows.map(p => p.id), drag.from ?? to, to);
    setDrag({ from: null, over: null });
    if (next) onReorder(next);
  };
  const dragFor = (p, i) => {
    if (!canDrag || openId === p.id) return { props: {} };
    return {
      dragging: drag.from === i,
      over: drag.from !== null && drag.over === i && drag.from !== i,
      props: {
        draggable: true,
        onDragStart: e => { e.dataTransfer.setData("text/plain", p.id); setDrag({ from: i, over: null }); },
        onDragOver: e => { e.preventDefault(); if (drag.over !== i) setDrag(d => ({ ...d, over: i })); },
        onDrop: e => { e.preventDefault(); drop(i); },
        onDragEnd: () => setDrag({ from: null, over: null }),
      },
    };
  };
  const select = { ...INP, width: "100%", minWidth: 0, padding: "0 8px" };

  return <div>
    {wide && <h2 style={{ fontFamily: "'DM Serif Display',serif", fontSize: 24, margin: "0 0 12px" }}>🛍️ 상품 관리</h2>}
    <Segmented label="상품 목록 종류" style={{ marginBottom: 8 }} value={archived} onChange={v => setView({ archived: v, q: "", category: "all", openId: null })}
      items={[[false, `상품 ${all.length}`], [true, `🗂 보관함 ${archivedCount}`]]} />
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
      <div style={{ display: "flex", gap: 8, flex: "1 1 320px", minWidth: 0 }}>
        <input type="search" value={q} onChange={e => setView({ q: e.target.value })} placeholder="상품명·브랜드 검색" aria-label="상품 검색" style={{ ...INP, flex: 1, minWidth: 0 }} />
        {!archived && <button type="button" onClick={onAdd} style={{ ...BTN44, flex: "none", whiteSpace: "nowrap" }}>+ 상품 추가</button>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, flex: "1 1 320px", minWidth: 0 }}>
        <select aria-label="카테고리" value={category} onChange={e => setView({ category: e.target.value })} style={select}>
          <option value="all">전체 카테고리</option>
          {Object.entries(categories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="정렬" value={sort} onChange={e => setView({ sort: e.target.value })} style={select}>
          <option value="order">손님 화면 순서</option>
          <option value="name">이름순</option>
          <option value="price">가격 낮은순</option>
          <option value="priceDesc">가격 높은순</option>
          <option value="stock">재고 적은순</option>
          <option value="stockDesc">재고 많은순</option>
        </select>
      </div>
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
      <span style={{ flex: 1, fontSize: 12, color: C.tLight }}>{rows.length}개 상품</span>
      {!archived && <button type="button" onClick={() => setView({ reorder: true, openId: null })} style={GHOST44}>↕️ 순서 바꾸기</button>}
      <button type="button" onClick={() => onHistory("all")} style={GHOST44}>🕘 변경 기록</button>
    </div>
    {archived && <div style={hint}>보관한 상품은 손님 화면에 안 보여요. 언제든 복원할 수 있어요. 주문 이력이 없는 상품만 완전히 삭제할 수 있어요.</div>}
    {canDrag && rows.length > 1 && <div style={hint}>💡 접힌 줄을 끌어다 놓으면 순서가 바뀌고, 바로 손님 화면에 반영돼요.</div>}
    {hidden.length > 0 && <div role="status" style={{ ...hint, display: "flex", alignItems: "center", gap: 8, borderColor: "#F0C96A", color: "#8A5300", fontWeight: 600 }}>
      <span style={{ flex: 1 }}>저장 안 한 입력이 있는 상품 {hidden.length}개가 지금 목록에 없어요.</span>
      <button type="button" onClick={() => setView({ q: "", category: "all", archived: !!hidden[0].archived, openId: hidden[0].id })} style={GHOST44}>보기</button>
    </div>}
    {!rows.length && <div style={{ textAlign: "center", color: C.tLight, padding: "30px 0", fontSize: 14 }}>{q || category !== "all" ? "찾는 상품이 없어요" : archived ? "보관한 상품이 없어요" : "아직 상품이 없어요"}</div>}
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(340px,100%),1fr))", gap: 8, alignItems: "start" }}>
      {rows.map((p, i) => <Row key={p.id} p={p} open={openId === p.id} unsaved={unsaved.has(p.id)} drag={dragFor(p, i)} onToggle={() => setView({ openId: openId === p.id ? null : p.id })}>
        <div style={{ fontSize: 12, color: C.tLight, lineHeight: 1.6, overflowWrap: "anywhere", marginBottom: 10 }}>
          {[p.brand, p.nameEn].filter(Boolean).join(" · ")}
          <div>{categories[p.category] || p.category}{p.media && p.media.length > 0 && ` · 📷 ${p.media.length}`}{p.tiered && p.tiered.length > 0 && ` · 📦 ${p.tiered.length}구간`}</div>
          {p.tags && p.tags.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>{p.tags.map((tag, k) => <span key={k} style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 10, background: tag.color || "#EEE", color: tag.textColor || "#555" }}>{tag.label}</span>)}</div>}
        </div>
        {!p.archived && <ProductQuickEdit p={p} {...quick} saveMark={saveMarks[`p:${p.id}`]} drafts={drafts} setDraft={setDraft} />}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          {p.archived
            ? <button type="button" onClick={() => onArchive(p, false)} style={{ ...BTN44, flex: 1 }}>📤 복원</button>
            : <button type="button" onClick={() => onEdit(p)} style={{ ...BTN44, flex: 1 }}>✏️ 수정</button>}
          <button type="button" onClick={() => onHistory(p.id)} style={{ ...GHOST44, flex: 1 }}>🕘 기록</button>
          {!p.archived && <button type="button" onClick={() => onArchive(p, true)} style={{ ...GHOST44, flex: 1 }}>🗂 보관</button>}
          {p.archived && canDeleteProduct(p, orders) && <button type="button" onClick={() => onDelete(p)} style={{ ...DANGER44, flex: 1 }}>🗑 삭제</button>}
        </div>
        {p.archived && !canDeleteProduct(p, orders) && <div style={{ fontSize: 12, color: C.tLight, marginTop: 6 }}>주문 이력이 있어 삭제할 수 없어요</div>}
      </Row>)}
    </div>
  </div>;
}
