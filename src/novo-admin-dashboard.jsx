import React, { useState, useEffect, useMemo, useRef } from "react";
import { fulfillMethodOf } from "./fulfill";
import { METHOD_KO } from "./admin/MethodPicker";
import { RefundSheet } from "./admin/Refunds";
import { METHOD_LABEL } from "./refunds";
import {
  subscribeProducts, subscribeOrders, subscribePromos, subscribeCategories,
  addProduct, updateProduct, deleteProduct, reorderProducts,
  subscribeOrderEvents,
  saveCategory, deleteCategory,
  addPromo, updatePromo, deletePromo,
  uploadProductMedia,
  loginAdmin, logoutAdmin, subscribeAuth, getAdminClaims, getAdminIdToken,
} from "./firebase";
import { adminGate, loginErrorMessage } from "./adminGate";
import { adminApi, setAdminTokenSource, adminSetNote, adminSendNotice, adminArchiveOrder, adminDeleteOrder, adminTestMail, adminProductSave, adminProductRevert, adminProductHistory } from "./api";
import FramedImg from "./FramedImg";
import { frameOf, frameFields, dragFrame, isDefaultFrame, resetFrame } from "./photoFrame";
import { csvCell, csvRow, shippingCsv } from "./csv";
import { ALLERGENS, toProductInfoFields, fromProductDoc } from "./productInfo";
import { stockDeltas } from "./stockDeltas";
import { C, INP, BTN, BTNS, LBL } from "./admin/theme";
import TodayView from "./admin/TodayView";
import { OrdersList, PackView, BulkShipView } from "./admin/OrdersView";
import StockView from "./admin/StockView";
import MoreView from "./admin/MoreView";
import ProductQuickEdit from "./admin/ProductQuickEdit";
import ProductHistory from "./admin/ProductHistory";
import { prepTargets, infoPatch, shapeStockDelta } from "./admin/productEdit";
import { ConfirmSheet, MessageSheet, useWide } from "./admin/ui";
import { salesSummary, laDay, nextStep, money, noticeAllowed, canDeleteProduct } from "./admin/adminLogic";
import { errKo, skipReasonKo, toMs, holdsStock, isUnpaidHold, isOverdue, needsCleanup, cleanupKind, cleanupReason, heldByOrders, ageText, PAYMENT_KO, FULFILL_KO } from "./adminOrders";

// MODULE-LEVEL CONSTANTS (never re-created)
const STATUS = {
  pending_payment: { label: "결제 대기", color: "#E67E22", bg: "#FFF3E0" },
  payment_submitted: { label: "결제 확인중", color: "#F39C12", bg: "#FFF8E1" },
  confirmed: { label: "결제 확인", color: "#27AE60", bg: "#E8F5E9" },
  preparing: { label: "준비중", color: "#2980B9", bg: "#E3F2FD" },
  shipped: { label: "배송중", color: "#8E44AD", bg: "#F3E5F5" },
  delivered: { label: "배송 완료", color: "#2C3E50", bg: "#ECEFF1" },
  cancelled: { label: "취소", color: "#95A5A6", bg: "#F5F5F5" },
};
const PREV_STATUS = {
  payment_submitted: "pending_payment",
  confirmed: "payment_submitted",
  preparing: "confirmed",
  shipped: "preparing",
  delivered: "shipped",
};
const TAG_PRESETS = [
  {label:"무염",color:"#E8F5E9",textColor:"#2E7D32"},{label:"저염",color:"#E8F5E9",textColor:"#2E7D32"},
  {label:"유기농",color:"#FFF8E1",textColor:"#F57F17"},{label:"무첨가",color:"#E3F2FD",textColor:"#1565C0"},
  {label:"유통기한 짧음",color:"#FDEDED",textColor:"#C0392B"},{label:"냉장보관",color:"#E0F7FA",textColor:"#00838F"},
  {label:"인기상품",color:"#FFF0F3",textColor:"#C2185B"},{label:"신상품",color:"#F3E5F5",textColor:"#7B1FA2"},
];

// Phone: five tabs in a bar at the bottom (categories and promos live under "더보기"). Wide screens: all of them across the top.
const PHONE_TABS = [
  {k:"today",i:"🏠",l:"할 일"},
  {k:"orders",i:"📋",l:"주문"},
  {k:"inventory",i:"📦",l:"재고"},
  {k:"products",i:"🛍️",l:"상품"},
  {k:"more",i:"☰",l:"더보기"},
];
const WIDE_TABS = [
  {k:"today",i:"🏠",l:"할 일"},
  {k:"orders",i:"📋",l:"주문"},
  {k:"inventory",i:"📦",l:"재고"},
  {k:"products",i:"🛍️",l:"상품"},
  {k:"categories",i:"📂",l:"카테고리"},
  {k:"promos",i:"🎟️",l:"프로모션"},
  {k:"more",i:"☰",l:"더보기"},
];
const SCREEN_TITLE = {today:"할 일",orders:"주문",inventory:"재고",products:"상품",categories:"카테고리",promos:"프로모션",more:"더보기"};

// Photo frame editor: a square like the customer cards; drag inside it to move the photo, slide to zoom, pick fill / whole photo
function PhotoFrameEditor({ m, onChange }) {
  const box = useRef(null); const drag = useRef(null);
  const f = frameOf(m);
  const set = patch => onChange({ ...f, ...patch });
  const down = e => { drag.current = { x: e.clientX, y: e.clientY }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {} };
  const move = e => { const d = drag.current; if (!d) return; const size = box.current ? box.current.getBoundingClientRect().width : 240; onChange(dragFrame(m, e.clientX - d.x, e.clientY - d.y, size)); drag.current = { x: e.clientX, y: e.clientY }; };
  const up = () => { drag.current = null; };
  const seg = (k, label) => <button type="button" onClick={() => set({ fit: k })} aria-pressed={f.fit === k} style={{ ...BTNS, flex: 1, background: f.fit === k ? C.primary : "#FFF", color: f.fit === k ? "#FFF" : C.text, border: `1px solid ${f.fit === k ? C.primary : C.border}` }}>{label}</button>;
  return (
    <div style={{ marginTop: 10, border: `1px solid ${C.border}`, borderRadius: 12, padding: 12, background: "#FAFAFA" }}>
      <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>🖼️ 사진 보정 <span style={{ fontWeight: 400, color: C.tLight }}>· 고객 상품 카드에 보이는 모습 그대로예요</span></div>
      <div ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="img" aria-label="사진 미리보기. 끌어서 위치를 옮기세요"
        style={{ position: "relative", width: "100%", maxWidth: 260, aspectRatio: "1 / 1", margin: "0 auto", borderRadius: 18, overflow: "hidden", background: "#F5F5F7", cursor: "grab", touchAction: "none", userSelect: "none" }}>
        <FramedImg m={m} draggable={false} />
      </div>
      <div style={{ fontSize: 11, color: C.tLight, textAlign: "center", margin: "6px 0 10px" }}>사진 위에서 끌어서 위치를 옮겨요</div>
      <label style={{ ...LBL, display: "flex", justifyContent: "space-between" }}><span>확대</span><span>{f.zoom.toFixed(1)}배</span></label>
      <input type="range" min="1" max="3" step="0.1" value={f.zoom} onChange={e => set({ zoom: Number(e.target.value) })} aria-label="확대 (1~3배)" style={{ width: "100%" }} />
      <div style={{ display: "flex", gap: 6, marginTop: 10 }}>{seg("cover", "꽉 채우기")}{seg("contain", "전체 보이기")}</div>
      <button type="button" disabled={isDefaultFrame(m)} onClick={() => onChange(resetFrame())} style={{ ...BTNS, width: "100%", marginTop: 8, background: "#FFF", color: C.text, border: `1px solid ${C.border}`, opacity: isDefaultFrame(m) ? 0.5 : 1 }}>처음으로</button>
    </div>
  );
}

// Related products: pick up to 8 other products, in the order they should show under this product
function RelatedPicker({ ids, onChange, products, selfId }) {
  const [q, setQ] = useState("");
  const byId = id => products.find(x => x.id === id);
  const name = p => p.nameKo || p.nameEn || p.id;
  const shown = ids.filter(id => id !== selfId);
  const cands = products.filter(p => p.id !== selfId && !shown.includes(p.id) && p.active !== false && (!q.trim() || `${p.nameKo||""} ${p.nameEn||""} ${p.brand||""}`.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 8);
  const mv = (i, d) => { const a = [...shown]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; onChange(a); };
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ ...LBL, marginBottom: 6 }}>🔗 함께 보면 좋은 상품 ({shown.length}/8)</label>
      <div style={{ fontSize: 11, color: C.tLight, marginBottom: 6 }}>상품 상세 아래에 이 순서로 보여요. 비워 두면 같은 브랜드 상품이 자동으로 나와요.</div>
      {shown.map((id, i) => { const p = byId(id); return (
        <div key={id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px", border: `1px solid ${C.border}`, borderRadius: 8, marginBottom: 4, fontSize: 12, opacity: p && p.active !== false ? 1 : 0.6 }}>
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p ? name(p) : `(없는 상품) ${id}`}{p && p.active === false ? " · 판매중단" : ""}</span>
          <button type="button" onClick={() => mv(i, -1)} disabled={i === 0} aria-label="위로" style={{ ...BTNS, padding: "2px 8px", background: "#FFF", color: C.text, border: `1px solid ${C.border}` }}>▲</button>
          <button type="button" onClick={() => mv(i, 1)} disabled={i === shown.length - 1} aria-label="아래로" style={{ ...BTNS, padding: "2px 8px", background: "#FFF", color: C.text, border: `1px solid ${C.border}` }}>▼</button>
          <button type="button" onClick={() => onChange(shown.filter(x => x !== id))} aria-label="빼기" style={{ ...BTNS, padding: "2px 8px", background: "#FFF", color: C.danger, border: `1px solid ${C.border}` }}>✕</button>
        </div>); })}
      {shown.length < 8 && <>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="상품 이름·브랜드로 찾기" style={{ ...INP, padding: "7px 10px", fontSize: 12, marginTop: 4 }} />
        <div style={{ maxHeight: 150, overflow: "auto", marginTop: 4 }}>
          {cands.map(p => <button type="button" key={p.id} onClick={() => { onChange([...shown, p.id]); setQ(""); }} style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", borderBottom: `1px solid ${C.border}`, padding: "7px 6px", fontSize: 12, cursor: "pointer" }}>＋ {name(p)}{p.brand ? <span style={{ color: C.tLight }}> · {p.brand}</span> : null}</button>)}
          {cands.length === 0 && <div style={{ fontSize: 12, color: C.tLight, padding: 6 }}>찾는 상품이 없어요</div>}
        </div>
      </>}
    </div>
  );
}

// Photos and options in the shape they are stored.
const toMediaFields = media => (media||[]).filter(m=>m.url&&!m.url.startsWith("data:")).map(m=>({type:m.type||"image",url:m.url,alt:m.alt||"",...(m.poster?{poster:m.poster}:{}),...((m.type||"image")==="image"&&!isDefaultFrame(m)?frameFields(m):{})}));
const toVariantFields = variants => (variants||[]).filter(v=>v.label&&String(v.price??"").trim()!=="").map(v=>({label:v.label,price:Number(v.price),stock:Number(v.stock)||0}));
// A stored product in the shape the form saves it, to see which fields the owner changed.
const formInfo = p => ({ ...p, image:p.image||"📦", media:toMediaFields(p.media), variants:toVariantFields(p.variants), category:p.category||"", price:Number(p.price)||0, sale:!!p.sale, salePrice:Number(p.salePrice)||0, active:p.active!==false, mixMatch:!!p.mixMatch, minQty:Number(p.minQty)||0, packStep:Number(p.packStep)||0, brand:p.brand||"", descKo:p.descKo||"", descEn:p.descEn||"", tags:p.tags||[], relatedIds:(p.relatedIds||[]).filter(Boolean).slice(0,8), tiered:(p.tiered||[]).map(t=>({qty:Number(t.qty),price:Number(t.price)})), ...toProductInfoFields(fromProductDoc(p)) });

// ProductFormModal — 100% self-contained, own state/styles/saving
function ProductFormModal({ initialData, initialCategories, editPid, liveProducts, onDone, onClose }) {
  const [pf, setPf] = useState({...initialData, ...fromProductDoc(initialData), price: initialData.price || "", stock: initialData.stock || "", salePrice: initialData.salePrice || ""});
  const [pendingFiles, setPendingFiles] = useState([]);
  const [selPic, setSelPic] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const initialSnap = useRef(null);
  if (initialSnap.current === null) initialSnap.current = JSON.stringify(pf);
  const isDirty = () => pendingFiles.length > 0 || JSON.stringify(pf) !== initialSnap.current;
  const handleClose = () => { if (isDirty() && !window.confirm("저장하지 않은 변경 내용이 있습니다.\n닫으면 입력한 내용이 사라집니다. 그래도 닫으시겠습니까?")) return; onClose(); };
  const [customColor, setCustomColor] = useState({bg:"#FFFFFF",fg:"#333333"});
  const handleFileSelect = (files) => {
    const max = 20 - (pf.media || []).length;
    [...files].filter(f => f.type.startsWith("image/") || f.type.startsWith("video/")).slice(0, max).forEach(file => {
      const r = new FileReader();
      r.onload = ev => { const isVid = file.type.startsWith("video/"); setPf(prev => { const nm = [...(prev.media||[]),{type:isVid?"video":"image",url:ev.target.result,alt:file.name,fileName:file.name}]; setPendingFiles(pf2=>[...pf2,{index:nm.length-1,file}]); return {...prev,media:nm}; }); };
      r.readAsDataURL(file);
    });
  };
  const handleSave = async () => {
    const errors = [];
    const zeros = [];
    const blank = v => String(v ?? "").trim() === "";
    const tooBad = (v, name) => { if (blank(v)) errors.push(name + "을(를) 입력하세요"); else if (!Number.isFinite(Number(v))) errors.push(name + "은(는) 숫자여야 합니다"); else if (Number(v) < 0) errors.push(name + "은(는) 0 이상이어야 합니다"); else return false; return true; };
    if (!pf.nameEn || !pf.nameKo) errors.push("제품명을 입력하세요");
    const vRows = (pf.variants || []).map((v, i) => ({ v, n: i + 1 })).filter(({ v }) => !(blank(v.label) && blank(v.price)));
    const hasVariants = vRows.length > 0;
    // With options the customer page takes the price from the options, so the main price may stay empty
    if (!(hasVariants && blank(pf.price))) { if (!tooBad(pf.price, "가격($)") && Number(pf.price) === 0) zeros.push("가격($)이 0입니다. 고객 화면에는 구매 버튼 대신 '인스타그램으로 가격 묻기'가 나오고, 장바구니에 담을 수 없습니다."); }
    if (Number(pf.stock) < 0) errors.push("재고는 0 이상이어야 합니다");
    if (pf.sale) { if (!tooBad(pf.salePrice, "세일 가격")) { if (Number(pf.salePrice) === 0) errors.push("세일 가격은 0보다 커야 합니다 (세일을 끄려면 '세일' 체크를 해제하세요)"); else if (Number(pf.price) > 0 && Number(pf.salePrice) >= Number(pf.price)) errors.push("세일가격은 정가보다 낮아야 합니다"); } }
    vRows.forEach(({ v, n }) => {
      if (blank(v.label)) { errors.push(`옵션 ${n}번: 옵션명을 입력하세요`); return; }
      if (!tooBad(v.price, `옵션 ${n}번(${v.label}) 가격`) && Number(v.price) === 0) errors.push(`옵션 ${n}번(${v.label}) 가격은 0보다 커야 합니다`); // the customer page would sell a 0-priced option for $0
    });
    (pf.tiered || []).forEach((t, i) => {
      if (blank(t.qty) && blank(t.price)) return;
      if (blank(t.qty) || !(Number(t.qty) > 0)) errors.push(`수량별 할인 ${i + 1}번: 수량을 1 이상으로 입력하세요`);
      if (!tooBad(t.price, `수량별 할인 ${i + 1}번 가격`) && Number(t.price) === 0) errors.push(`수량별 할인 ${i + 1}번 가격은 0보다 커야 합니다`);
    });
    if (errors.length > 0) { setMsg("저장되지 않았습니다. 확인해 주세요: " + errors.join(" / ")); setTimeout(()=>setMsg(""),8000); return; }
    if (zeros.length > 0 && !window.confirm(zeros.join("\n") + "\n\n정말 이대로 저장하시겠습니까?")) return;
    setSaving(true);
    try {
      const productId = editPid || `p${Date.now()}`;
      let updatedMedia = [...(pf.media||[])];
      let failedUploads = 0;
      for (const {index,file} of pendingFiles) { try { const url = await uploadProductMedia(productId,file,index); if(updatedMedia[index]) updatedMedia[index]={...updatedMedia[index],url,fileName:file.name}; } catch(err){failedUploads++;console.error("Upload failed:",err);} }
      const cleanMedia = toMediaFields(updatedMedia);
      const cleanVariants = toVariantFields(pf.variants);
      // Stock numbers: an existing product's stock is changed only by the delta below (the server adds it to what is there now),
      // so the product write carries the CURRENT stock, not the number from when the form was opened. New products and new options keep what was typed.
      const typedStock = Number(pf.stock)||0;
      const hasV = cleanVariants.length>0;
      const live = editPid ? (liveProducts&&liveProducts.current||[]).find(x=>x.id===editPid) : null;
      const sameShape = !!(editPid && live && hasV === ((initialData.variants||[]).filter(v=>v.label).length>0));
      const deltas = sameShape ? stockDeltas({id:productId,stock:initialData.stock,variants:(initialData.variants||[]).filter(v=>v.label)},{id:productId,stock:typedStock,variants:cleanVariants}) : [];
      const liveFlavor = label => (live.variants||[]).find(v=>v.label===label);
      const writeStock = sameShape && !hasV ? (Number(live.stock)||0) : typedStock;
      const writeVariants = cleanVariants.map(v=>sameShape&&liveFlavor(v.label)?{...v,stock:Number(liveFlavor(v.label).stock)||0}:v);
      const data = { category:pf.category, brand:pf.brand||"", nameEn:pf.nameEn, nameKo:pf.nameKo, price:Number(pf.price)||0, stock:writeStock, image:pf.image||"📦", sale:pf.sale||false, salePrice:Number(pf.salePrice)||0, active:pf.active!==false, media:cleanMedia, tiered:(pf.tiered||[]).filter(t=>!(String(t.qty??"").trim()===""&&String(t.price??"").trim()==="")).map(t=>({qty:Number(t.qty),price:Number(t.price)})), mixMatch:!!pf.mixMatch, minQty:Number(pf.minQty)||0, packStep:Number(pf.packStep)||0, descKo:pf.descKo||"", descEn:pf.descEn||"", ...toProductInfoFields(pf), tags:pf.tags||[], relatedIds:(pf.relatedIds||[]).filter(id=>id&&id!==productId).slice(0,8), variants:writeVariants };
      // An existing product: what the owner changed goes through productSave, so it is in the history (the server keeps
      // the stock as it is). Stock is written here only when options were turned on or off; otherwise it moves by the deltas below.
      if (editPid) {
        const patch = infoPatch(formInfo(initialData), data);
        if (Object.keys(patch).length) await adminProductSave(editPid, patch);
        // Options turned on or off: the product's own stock moves by the usual stock action.
        if (!sameShape && live) {
          const delta = shapeStockDelta({ removed: !hasV, typed: typedStock, initial: Number(initialData.stock)||0, live: Number(live.stock)||0 });
          if (delta) deltas.push({ productId, variant: null, delta });
        }
      } else await addProduct({id:productId,...data});
      const stockFails = [];
      for (const d of deltas) { try { await adminApi("stock", d); } catch(err) { stockFails.push(`${d.variant||"재고"}: ${errKo(err)}`); } }
      if (stockFails.length > 0) { onDone(`저장됨 · 하지만 재고 변경 ${stockFails.length}건은 반영되지 않았습니다 (${stockFails.join(" / ")}). 재고 관리에서 다시 맞춰 주세요`, true); setSaving(false); return; }
      onDone(failedUploads > 0 ? `저장됨 · 사진/영상 ${failedUploads}개는 올리지 못했습니다. 다시 올려 주세요` : editPid ? "수정 완료" : "추가 완료", failedUploads > 0);
    } catch(err) { setMsg(err&&err.name==="ApiError" ? "저장 실패: 아무것도 저장되지 않았습니다. "+errKo(err) : "저장 실패: 인터넷 연결을 확인하고 다시 시도해 주세요. ("+(err&&err.message||"알 수 없는 오류")+")"); }
    setSaving(false);
  };
  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.5)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div style={{background:"#FFF",borderRadius:16,maxWidth:520,width:"100%",maxHeight:"85vh",overflow:"auto",padding:24}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
          <h3 style={{margin:0,fontSize:18,fontWeight:700}}>{editPid?"제품 수정":"새 제품 추가"}</h3>
          <button onClick={handleClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:C.tLight}}>✕</button>
        </div>
        <div style={{marginBottom:12}}><label style={LBL}>브랜드 (Brand)</label><input value={pf.brand||""} onChange={e=>setPf(p=>({...p,brand:e.target.value}))} type="text" placeholder="예: 베베쿡, 짱죽, 맘마밀" style={INP}/></div>
        <div style={{marginBottom:12}}><label style={LBL}>제품명 (한국어)</label><input value={pf.nameKo} onChange={e=>setPf(p=>({...p,nameKo:e.target.value}))} type="text" style={INP}/></div>
        <div style={{marginBottom:12}}><label style={LBL}>Product Name (EN)</label><input value={pf.nameEn} onChange={e=>setPf(p=>({...p,nameEn:e.target.value}))} type="text" style={INP}/></div>
        <div style={{marginBottom:12}}><label style={LBL}>가격 ($)</label><input value={pf.price} onChange={e=>setPf(p=>({...p,price:e.target.value}))} type="number" placeholder="0.00" style={INP}/></div>
        <div style={{marginBottom:12}}><label style={LBL}>재고</label><input value={pf.stock} onChange={e=>setPf(p=>({...p,stock:e.target.value}))} type="number" placeholder="0" style={INP}/></div>
        <div style={{marginBottom:12}}><label style={LBL}>이모지 (대체용)</label><input value={pf.image} onChange={e=>setPf(p=>({...p,image:e.target.value}))} type="text" style={INP}/></div>
        <div style={{marginBottom:12}}><label style={LBL}>📝 제품 설명 (한국어)</label><textarea value={pf.descKo||""} onChange={e=>setPf(p=>({...p,descKo:e.target.value}))} placeholder="예: 4개월 이상 아기를 위한 유기농 쌀미음" rows={3} style={{...INP,resize:"vertical"}}/></div>
        <div style={{marginBottom:12}}><label style={LBL}>📝 Description (EN)</label><textarea value={pf.descEn||""} onChange={e=>setPf(p=>({...p,descEn:e.target.value}))} placeholder="e.g. Organic rice porridge for babies 4+ months" rows={3} style={{...INP,resize:"vertical"}}/></div>
        <div style={{marginBottom:14,padding:12,border:`1px solid ${C.border}`,borderRadius:12,background:"#FAFAFA"}}>
          <div style={{fontSize:13,fontWeight:700,marginBottom:2}}>🍼 상품 정보 (선택)</div>
          <div style={{fontSize:11,color:C.tLight,marginBottom:10}}>비워 두면 고객 화면에 나오지 않습니다. 칸을 지우고 저장하면 저장된 값도 지워집니다.</div>
          <div style={{marginBottom:10}}><label style={LBL}>월령 (몇 개월부터, 0~36)</label><div style={{display:"flex",alignItems:"center",gap:6}}><input value={pf.ageMonths??""} onChange={e=>setPf(p=>({...p,ageMonths:e.target.value}))} type="number" min="0" max="36" step="1" placeholder="예: 6" style={{...INP,width:100}}/><span style={{fontSize:12,color:C.tLight}}>개월부터</span></div></div>
          <div style={{marginBottom:10}}><label style={LBL}>원재료 (한국어)</label><textarea value={pf.ingredientsKo||""} onChange={e=>setPf(p=>({...p,ingredientsKo:e.target.value}))} placeholder="예: 쌀(국산) 40%, 소고기(호주산) 10%, 양파" rows={2} style={{...INP,resize:"vertical"}}/></div>
          <div style={{marginBottom:10}}><label style={LBL}>Ingredients (EN)</label><textarea value={pf.ingredientsEn||""} onChange={e=>setPf(p=>({...p,ingredientsEn:e.target.value}))} placeholder="비우면 한국어 원재료가 영어 화면에도 나옵니다" rows={2} style={{...INP,resize:"vertical"}}/></div>
          <div style={{marginBottom:10}}>
            <label style={{...LBL,marginBottom:6}}>⚠️ 알레르기 유발 성분</label>
            <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>{ALLERGENS.map(a=>{const on=(pf.allergens||[]).includes(a.key);return(<label key={a.key} style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:12,cursor:"pointer",padding:"4px 10px",borderRadius:16,border:`1px solid ${on?C.danger:C.border}`,background:on?C.dLight:"#FFF",color:on?C.danger:C.text,fontWeight:on?700:500}}><input type="checkbox" checked={on} onChange={e=>setPf(p=>{const cur=p.allergens||[];return{...p,allergens:e.target.checked?[...cur,a.key]:cur.filter(k=>k!==a.key),allergenNone:false};})}/>{a.ko}</label>);})}</div>
            <label style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:12,cursor:"pointer",fontWeight:600}}><input type="checkbox" checked={!!pf.allergenNone} onChange={e=>setPf(p=>({...p,allergenNone:e.target.checked,allergens:e.target.checked?[]:(p.allergens||[])}))}/>알레르기 유발 성분 없음 (직접 확인했을 때만 체크)</label>
            <div style={{fontSize:11,color:C.tLight,marginTop:4}}>아무것도 체크하지 않으면 "입력 안 함"이라 고객 화면에 알레르기 줄이 나오지 않습니다.</div>
          </div>
          <div style={{marginBottom:10}}><label style={LBL}>알레르기 메모 (한국어)</label><input value={pf.allergenNoteKo||""} onChange={e=>setPf(p=>({...p,allergenNoteKo:e.target.value}))} type="text" placeholder="예: 땅콩을 사용한 제품과 같은 제조시설에서 제조" style={INP}/></div>
          <div style={{marginBottom:10}}><label style={LBL}>Allergen note (EN)</label><input value={pf.allergenNoteEn||""} onChange={e=>setPf(p=>({...p,allergenNoteEn:e.target.value}))} type="text" placeholder="e.g. Made in a facility that also processes peanuts" style={INP}/></div>
          <div style={{marginBottom:10}}><label style={LBL}>보관 방법 (한국어)</label><input value={pf.storageKo||""} onChange={e=>setPf(p=>({...p,storageKo:e.target.value}))} type="text" placeholder="예: 냉동 보관, 해동 후 24시간 이내 섭취" style={INP}/></div>
          <div><label style={LBL}>Storage (EN)</label><input value={pf.storageEn||""} onChange={e=>setPf(p=>({...p,storageEn:e.target.value}))} type="text" placeholder="e.g. Keep frozen. Use within 24 hours after thawing" style={INP}/></div>
        </div>
        <RelatedPicker ids={pf.relatedIds||[]} onChange={ids=>setPf(p=>({...p,relatedIds:ids}))} products={(liveProducts&&liveProducts.current)||[]} selfId={editPid||pf.id}/>
        <div style={{marginBottom:12}}>
          <label style={{...LBL,marginBottom:6}}>🏷️ 제품 태그</label>
          <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>{(pf.tags||[]).map((tag,i)=>(<span key={i} style={{display:"inline-flex",alignItems:"center",gap:6,background:tag.color||"#EAF5FA",color:tag.textColor||"#2980B9",padding:"5px 12px",borderRadius:20,fontSize:12,fontWeight:600}}><span>{tag.label}</span><button onClick={()=>setPf(p=>{const nt=[...(p.tags||[])];nt.splice(i,1);return{...p,tags:nt};})} style={{background:"none",border:"none",cursor:"pointer",color:"inherit",fontSize:13,padding:0,lineHeight:1,fontWeight:700}}>✕</button></span>))}</div>
          <div style={{display:"flex",gap:4,flexWrap:"wrap",marginBottom:8}}>{TAG_PRESETS.map(preset=>(<button key={preset.label} onClick={()=>setPf(p=>{if((p.tags||[]).some(t=>t.label===preset.label))return p;return{...p,tags:[...(p.tags||[]),preset]};})} style={{...BTNS,padding:"3px 8px",fontSize:10,background:preset.color,color:preset.textColor,border:`1px solid ${preset.textColor}22`,opacity:(pf.tags||[]).some(t=>t.label===preset.label)?0.4:1}}>+ {preset.label}</button>))}</div>
          <div style={{fontSize:11,fontWeight:600,color:C.tLight,marginBottom:4}}>커스텀 태그 추가</div>
          <div style={{display:"flex",gap:6,marginBottom:6,alignItems:"center"}}>
            <input id="novo-custom-tag" placeholder="태그 이름 입력" style={{...INP,flex:1,padding:"6px 10px",fontSize:12}}/>
            <button onClick={()=>{const el=document.getElementById("novo-custom-tag");if(!el||!el.value.trim())return;setPf(p=>({...p,tags:[...(p.tags||[]),{label:el.value.trim(),color:customColor.bg,textColor:customColor.fg}]}));el.value="";}} style={{...BTNS,background:C.primary,whiteSpace:"nowrap"}}>+ 추가</button>
          </div>
          <div style={{display:"flex",gap:4,flexWrap:"wrap",marginBottom:8,alignItems:"center"}}>
            <span style={{fontSize:10,color:C.tLight,marginRight:2}}>색상:</span>
            {[{label:"흰색",bg:"#FFFFFF",fg:"#333333"},{label:"빨강",bg:"#FDEDED",fg:"#C0392B"},{label:"주황",bg:"#FFF3E0",fg:"#E67E22"},{label:"노랑",bg:"#FFF8E1",fg:"#F57F17"},{label:"초록",bg:"#E8F5E9",fg:"#2E7D32"},{label:"파랑",bg:"#E3F2FD",fg:"#1565C0"},{label:"보라",bg:"#F3E5F5",fg:"#7B1FA2"},{label:"분홍",bg:"#FFF0F3",fg:"#C2185B"},{label:"하늘",bg:"#E0F7FA",fg:"#00838F"},{label:"회색",bg:"#F5F5F5",fg:"#555555"}].map(c2=>(
              <button key={c2.label} onClick={()=>setCustomColor({bg:c2.bg,fg:c2.fg})} style={{padding:"4px 10px",borderRadius:12,fontSize:10,fontWeight:600,border:`1px solid ${c2.fg}33`,background:c2.bg,color:c2.fg,cursor:"pointer",fontFamily:"'DM Sans',sans-serif",outline:customColor.bg===c2.bg?"2px solid #333":"none",outlineOffset:1}}>
                {c2.label}
              </button>
            ))}
          </div>
        </div>
        <div style={{marginBottom:12}}>
          <label style={{...LBL,marginBottom:8}}>📷 제품 이미지/영상 (최대 10개)</label>
          {(pf.media||[]).length<10&&<div style={{marginBottom:10}}>
            <div onDragOver={e=>{e.preventDefault();e.currentTarget.style.borderColor=C.primary;}} onDragLeave={e=>{e.currentTarget.style.borderColor=C.border;}} onDrop={e=>{e.preventDefault();e.currentTarget.style.borderColor=C.border;handleFileSelect(e.dataTransfer.files);}} style={{border:`2px dashed ${C.border}`,borderRadius:12,padding:"20px 16px",textAlign:"center",cursor:"pointer",background:"#FAFAFA"}} onClick={()=>document.getElementById("novo-file-input")?.click()}><div style={{fontSize:28,marginBottom:6}}>📤</div><div style={{fontSize:13,fontWeight:600,color:C.tLight}}>사진을 끌어오거나 탭하세요</div></div>
            <input id="novo-file-input" type="file" accept="image/*,video/*" multiple capture="environment" style={{display:"none"}} onChange={e=>{handleFileSelect(e.target.files);e.target.value="";}}/>
            <div style={{display:"flex",gap:6,marginTop:8}}><button onClick={()=>{const i=document.getElementById("novo-file-input");if(i){i.removeAttribute("capture");i.click();}}} style={{...BTNS,background:"#3498DB",flex:1}}>📁 갤러리</button><button onClick={()=>{const i=document.getElementById("novo-file-input");if(i){i.setAttribute("capture","environment");i.click();}}} style={{...BTNS,background:C.primary,flex:1}}>📸 카메라</button><button onClick={()=>setPf(p=>({...p,media:[...(p.media||[]),{type:"image",url:"",alt:""}]}))} style={{...BTNS,background:"#7F8C8D",flex:1}}>🔗 URL</button></div>
          </div>}
          {(pf.media||[]).length>0&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(90px,1fr))",gap:8,marginTop:8}}>{(pf.media||[]).map((m,i)=>(<div key={i} style={{position:"relative",borderRadius:8,overflow:"hidden",border:`1px solid ${C.border}`,background:"#F0EDE8"}}>{m.type==="video"?<div style={{width:"100%",height:90,display:"flex",alignItems:"center",justifyContent:"center",background:"#1A1A1A"}}><span style={{fontSize:24,color:"#FFF"}}>🎬</span></div>:m.url?<button type="button" onClick={()=>setSelPic(selPic===i?null:i)} aria-label={`사진 ${i+1} 보정`} aria-pressed={selPic===i} style={{display:"block",width:"100%",padding:0,border:"none",background:"#F5F5F7",cursor:"pointer",position:"relative",aspectRatio:"1 / 1",overflow:"hidden",boxShadow:selPic===i?`inset 0 0 0 3px ${C.primary}`:"none"}}><FramedImg m={m} loading="lazy"/>{selPic===i&&<span style={{position:"absolute",inset:0,boxShadow:`inset 0 0 0 3px ${C.primary}`}}/>}</button>:<div style={{width:"100%",height:90,display:"flex",alignItems:"center",justifyContent:"center"}}><input value={m.url} onChange={e=>setPf(p=>{const nm=[...(p.media||[])];nm[i]={...nm[i],url:e.target.value};return{...p,media:nm};})} placeholder="URL" style={{width:"80%",border:`1px solid ${C.border}`,borderRadius:4,padding:"4px 6px",fontSize:10,textAlign:"center"}}/></div>}<button onClick={()=>{setPf(p=>{const nm=[...(p.media||[])];nm.splice(i,1);return{...p,media:nm};});setSelPic(null);setPendingFiles(pf2=>pf2.filter(f=>f.index!==i).map(f=>f.index>i?{...f,index:f.index-1}:f));}} style={{position:"absolute",top:3,right:3,width:20,height:20,borderRadius:"50%",border:"none",background:"rgba(0,0,0,0.6)",color:"#FFF",fontSize:11,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>✕</button>{i===0&&<div style={{position:"absolute",bottom:3,left:3,background:C.primary,color:"#FFF",fontSize:8,fontWeight:700,padding:"1px 5px",borderRadius:3}}>대표</div>}</div>))}</div>}
          {selPic!==null&&(pf.media||[])[selPic]&&(pf.media||[])[selPic].type!=="video"&&(pf.media||[])[selPic].url&&<PhotoFrameEditor m={pf.media[selPic]} onChange={fr=>setPf(p=>{const nm=[...(p.media||[])];nm[selPic]={...nm[selPic],...fr};return{...p,media:nm};})}/>}
          {(pf.media||[]).length>0&&selPic===null&&<div style={{fontSize:11,color:C.tLight,marginTop:6}}>💡 사진을 누르면 카드에 보이는 위치·크기를 고칠 수 있어요</div>}
          {(pf.media||[]).length>0&&<div style={{fontSize:11,color:C.tLight,marginTop:6}}>📷 {(pf.media||[]).filter(m=>m.type==="image").length}개 이미지 · 🎬 {(pf.media||[]).filter(m=>m.type==="video").length}개 영상{pendingFiles.length>0&&<span style={{color:C.warn,marginLeft:8}}>⏳ {pendingFiles.length}개 대기중</span>}</div>}
        </div>
        <div style={{marginBottom:12}}><label style={LBL}>카테고리</label><select value={pf.category} onChange={e=>setPf(p=>({...p,category:e.target.value}))} style={INP}>{Object.entries(initialCategories).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>
        <div style={{display:"flex",gap:12,marginBottom:12}}><label style={{display:"flex",alignItems:"center",gap:6,fontSize:13,cursor:"pointer"}}><input type="checkbox" checked={pf.sale} onChange={e=>setPf(p=>({...p,sale:e.target.checked}))}/>세일</label><label style={{display:"flex",alignItems:"center",gap:6,fontSize:13,cursor:"pointer"}} title="체크 해제 시 고객 사이트에서 이 제품이 숨겨집니다"><input type="checkbox" checked={pf.active} onChange={e=>setPf(p=>({...p,active:e.target.checked}))}/>사이트에 표시</label></div>
        {!pf.active&&<div style={{background:C.wLight,border:`1px solid ${C.warn}33`,borderRadius:8,padding:"8px 12px",fontSize:11,color:C.warn,fontWeight:600,marginBottom:12}}>⚠️ "사이트에 표시"가 꺼져 있으면 고객에게 이 제품이 보이지 않습니다</div>}
        {pf.sale&&<div style={{marginBottom:12}}><label style={LBL}>세일 가격</label><input value={pf.salePrice} onChange={e=>setPf(p=>({...p,salePrice:e.target.value}))} type="number" placeholder="0.00" style={INP}/></div>}
        <div style={{marginBottom:14}}>
          <label style={{...LBL,marginBottom:6}}>📦 수량별 할인 (선택사항)</label>
          {(pf.tiered||[]).map((tier,i)=>(<div key={i} style={{display:"flex",gap:6,marginBottom:6,alignItems:"center"}}><div style={{flex:1}}><input value={tier.qty} onChange={e=>setPf(p=>{const nt=[...(p.tiered||[])];nt[i]={...nt[i],qty:e.target.value};return{...p,tiered:nt};})} type="number" placeholder="수량" style={{...INP,padding:"6px 10px",fontSize:12}}/></div><span style={{fontSize:12,color:C.tLight}}>개 이상 →</span><div style={{flex:1}}><input value={tier.price} onChange={e=>setPf(p=>{const nt=[...(p.tiered||[])];nt[i]={...nt[i],price:e.target.value};return{...p,tiered:nt};})} type="number" step="0.01" placeholder="개당 가격" style={{...INP,padding:"6px 10px",fontSize:12}}/></div><span style={{fontSize:12,color:C.tLight}}>$</span><button onClick={()=>setPf(p=>{const nt=[...(p.tiered||[])];nt.splice(i,1);return{...p,tiered:nt};})} style={{...BTNS,padding:"4px 8px",background:C.danger}}>✕</button></div>))}
          <button onClick={()=>setPf(p=>({...p,tiered:[...(p.tiered||[]),{qty:"",price:""}]}))} style={{...BTNS,background:"#3498DB",marginTop:4}}>+ 수량 구간 추가</button>
          <label style={{display:"flex",alignItems:"center",gap:6,fontSize:13,cursor:"pointer",marginTop:8}} title="체크하면 옵션(맛)이 달라도 같은 상품 수량을 합쳐 할인 구간을 정합니다"><input type="checkbox" checked={!!pf.mixMatch} onChange={e=>setPf(p=>({...p,mixMatch:e.target.checked}))}/>옵션(맛) 섞어도 수량 합산</label>
          <div style={{display:"flex",alignItems:"center",gap:6,marginTop:8}}><span style={{fontSize:13}}>최소 구매 수량</span><input value={pf.minQty??""} onChange={e=>setPf(p=>({...p,minQty:e.target.value}))} type="number" min="0" placeholder="0" style={{...INP,padding:"6px 10px",fontSize:12,width:80}}/><span style={{fontSize:12,color:C.tLight}}>개 (0 = 제한 없음, 옵션 합산)</span></div>
          <div style={{display:"flex",alignItems:"center",gap:6,marginTop:8}}><span style={{fontSize:13}}>묶음 단위</span><input value={pf.packStep??""} onChange={e=>setPf(p=>({...p,packStep:e.target.value}))} type="number" min="0" placeholder="0" style={{...INP,padding:"6px 10px",fontSize:12,width:80}}/><span style={{fontSize:12,color:C.tLight}}>개 (0 = 제한 없음, 옵션 합산. 예: 5 → 5·10·15개만 구매)</span></div>
        </div>
        <div style={{marginBottom:14}}>
          <label style={{...LBL,marginBottom:6}}>🔀 옵션/사이즈 (선택사항)</label>
          <div style={{fontSize:11,color:C.tLight,marginBottom:8}}>예: 30봉 / 50봉, S / M / L 등</div>
          {(pf.variants||[]).map((v,i)=>(<div key={i} style={{display:"flex",gap:6,marginBottom:6,alignItems:"center"}}><div style={{flex:2}}><input value={v.label} onChange={e=>setPf(p=>{const nv=[...(p.variants||[])];nv[i]={...nv[i],label:e.target.value};return{...p,variants:nv};})} type="text" placeholder="옵션명 (예: 30봉)" style={{...INP,padding:"6px 10px",fontSize:12}}/></div><span style={{fontSize:12,color:C.tLight}}>→</span><div style={{flex:1}}><input value={v.price} onChange={e=>setPf(p=>{const nv=[...(p.variants||[])];nv[i]={...nv[i],price:e.target.value};return{...p,variants:nv};})} type="number" step="0.01" placeholder="가격($)" style={{...INP,padding:"6px 10px",fontSize:12}}/></div><div style={{flex:1}}><input value={v.stock==null?"":v.stock} onChange={e=>setPf(p=>{const nv=[...(p.variants||[])];nv[i]={...nv[i],stock:e.target.value};return{...p,variants:nv};})} type="number" placeholder="재고" style={{...INP,padding:"6px 10px",fontSize:12}}/></div><button onClick={()=>setPf(p=>{const nv=[...(p.variants||[])];nv.splice(i,1);return{...p,variants:nv};})} style={{...BTNS,padding:"4px 8px",background:C.danger}}>✕</button></div>))}
          <button onClick={()=>setPf(p=>({...p,variants:[...(p.variants||[]),{label:"",price:"",stock:""}]}))} style={{...BTNS,background:"#8E44AD",marginTop:4}}>+ 옵션 추가</button>
        </div>
        {msg&&<div role="alert" style={{background:C.dLight,color:C.danger,padding:"8px 12px",borderRadius:8,fontSize:12,marginTop:16}}>{msg}</div>}
        <div style={{display:"flex",gap:8,justifyContent:"flex-end",marginTop:16}}><button onClick={handleClose} style={{...BTN,background:"transparent",color:C.primary,border:`1px solid ${C.primary}`}}>취소</button><button onClick={handleSave} disabled={saving} style={{...BTN,opacity:saving?0.5:1}}>{saving?"저장 중...":"저장"}</button></div>
      </div>
    </div>
  );
}

const EVENT_KO = { create: "주문 접수", paid: "손님이 송금했다고 알림", edit: "손님이 주문 수정", cancel: "취소", confirm: "결제 확인", notFound: "입금 못 찾음", revert: "되돌리기", prepare: "준비 시작", ship: "발송", deliver: "배송 완료", setTracking: "송장 번호 저장", revive: "주문 되살리기", hold: "재고 잡기", markHeld: "재고 이미 빠져 있음으로 표시", markNotHeld: "재고 안 빠짐으로 표시", reissueLink: "링크 새로 만듦", migrate: "예전 주문 정리", notice: "손님 안내 보냄", setMethod: "받는 방법 바꿈", refund: "환불 기록", refundCancel: "환불 기록 취소" };
const ACTOR_KO = { customer: "손님", admin: "사장님", system: "시스템" };
// 주문 기록: orders/{id}/events, read only. Opened only when the owner unfolds it.
function OrderEvents({ orderId }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(false);
  useEffect(() => subscribeOrderEvents(orderId, r => { setRows(r); setErr(false); }, () => setErr(true)), [orderId]);
  if (err) return <div style={{fontSize:12,color:C.danger,padding:"6px 0"}}>주문 기록을 불러오지 못했어요 (읽기 권한이나 연결을 확인해 주세요)</div>;
  if (rows === null) return <div style={{fontSize:12,color:C.tLight,padding:"6px 0"}}>불러오는 중…</div>;
  if (!rows.length) return <div style={{fontSize:12,color:C.tLight,padding:"6px 0"}}>기록이 없어요 (예전 주문은 기록이 없을 수 있어요)</div>;
  return <div style={{display:"flex",flexDirection:"column",gap:3}}>{rows.map(ev=>{const ms=toMs(ev.at);return <div key={ev.id} style={{fontSize:12,display:"flex",gap:8,flexWrap:"wrap"}}><span style={{color:C.tLight,minWidth:120}}>{ms?new Date(ms).toLocaleString("ko-KR"):""}</span><span style={{fontWeight:600}}>{ACTOR_KO[ev.actor]||ev.actor}</span><span>{EVENT_KO[ev.type]||ev.type}{ev.type.startsWith("refund")&&ev.detail?` (${money(ev.detail.amount)} ${METHOD_LABEL[ev.detail.method]||""})`:""}{ev.type==="setMethod"&&ev.detail?` (${METHOD_KO[ev.detail.from]} → ${METHOD_KO[ev.detail.to]})`:""}{ev.from&&ev.to&&ev.from!==ev.to?` (${STATUS[ev.from]?.label||ev.from} → ${STATUS[ev.to]?.label||ev.to})`:""}</span></div>;})}</div>;
}

// Admin Component
export default function Admin() {
  const [gate, setGate] = useState("loading");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => subscribeAuth(async user => {
    if (user) setGate("loading");
    try {
      setGate(adminGate(user, user ? await getAdminClaims(user) : null));
    } catch {
      setError("로그인 확인에 실패했습니다. 다시 시도해 주세요");
      setGate("signed_out");
      // Sign out so the next sign-in changes the user and fires this listener again.
      logoutAdmin().catch(() => {});
    }
  }), []);

  // Admin stays mounted while the dashboard shows, so empty the password whenever the gate leaves "admin".
  useEffect(() => { if (gate === "signed_out" || gate === "not_admin") setPassword(""); }, [gate]);

  const handleLogin = async () => {
    setBusy(true);
    setError("");
    try {
      await loginAdmin(email, password);
      setPassword("");
    } catch (e) {
      console.error("Admin sign-in failed:", e.code);
      setError(loginErrorMessage(e.code));
    }
    setBusy(false);
  };

  if (gate === "admin") return <AdminDashboard onLogout={logoutAdmin}/>;

  return (
    <div style={{fontFamily:"'DM Sans',sans-serif",background:C.bg,minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center"}}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=DM+Serif+Display&display=swap" rel="stylesheet"/>
      <div style={{background:"#FFF",borderRadius:16,padding:32,maxWidth:360,width:"100%",margin:16,boxShadow:"0 4px 24px rgba(0,0,0,.1)",textAlign:"center"}}>
        <div style={{fontSize:40,marginBottom:12}}>🌿</div>
        <h2 style={{fontFamily:"'DM Serif Display',serif",fontSize:22,marginBottom:4}}>NOVO MARKET</h2>
        {gate === "loading" && <div style={{fontSize:12,color:C.tLight}}>확인 중…</div>}
        {gate === "not_admin" && <>
          <div style={{fontSize:14,color:C.danger,margin:"16px 0 20px"}}>관리자 계정이 아닙니다</div>
          <button onClick={logoutAdmin} style={{...BTN,width:"100%",padding:12,fontSize:14}}>로그아웃</button>
        </>}
        {gate === "signed_out" && <>
          <div style={{fontSize:12,color:C.tLight,marginBottom:24}}>관리자 로그인</div>
          <input value={email} onChange={e=>{setEmail(e.target.value);setError("");}} onKeyDown={e=>{if(e.key==="Enter")handleLogin();}} type="email" autoComplete="username" placeholder="이메일" style={{...INP,textAlign:"center",fontSize:15,marginBottom:12}}/>
          <input value={password} onChange={e=>{setPassword(e.target.value);setError("");}} onKeyDown={e=>{if(e.key==="Enter")handleLogin();}} type="password" autoComplete="current-password" placeholder="비밀번호" style={{...INP,textAlign:"center",fontSize:15,marginBottom:12}}/>
          {error&&<div style={{fontSize:12,color:C.danger,marginBottom:8}}>{error}</div>}
          <button onClick={handleLogin} disabled={busy} style={{...BTN,width:"100%",padding:12,fontSize:14,opacity:busy?0.5:1}}>로그인</button>
        </>}
      </div>
    </div>
  );
}

function AdminDashboard({onLogout}) {
  const [tab,setTab]=useState("today");const [products,setProducts]=useState([]);const [orders,setOrders]=useState([]);const [promos,setPromos]=useState([]);const [categories,setCategories]=useState({});const [loaded,setLoaded]=useState(false);
  const [showPF,setShowPF]=useState(false);const [refundFor,setRefundFor]=useState(null); // { id, amount?, reason?, skip? }
  const [editPid,setEditPid]=useState(null);const [pfInitial,setPfInitial]=useState(null);
  const [showPrF,setShowPrF]=useState(false);const [editPrCode,setEditPrCode]=useState(null);const [showCatF,setShowCatF]=useState(false);const [catForm,setCatForm]=useState({id:"",nameKo:"",nameEn:""});const [editCatId,setEditCatId]=useState(null);
  const [oTab,setOTab]=useState("submitted");const [oMeth,setOMeth]=useState("all");const [openOrderId,setOpenOrderId]=useState(null);const [oSub,setOSub]=useState("list");const [packed,setPacked]=useState({});const [bulkIds,setBulkIds]=useState([]);const [ask,setAsk]=useState(null);const [msg,setMsg]=useState(null);const [trkMark,setTrkMark]=useState({});const [stockMark,setStockMark]=useState({});const [lowOnly,setLowOnly]=useState(false);const [showClean,setShowClean]=useState(false);const markTimers=useRef({});const wide=useWide();const [search,setSearch]=useState("");const [notif,setNotif]=useState("");const [notifErr,setNotifErr]=useState(false);const notiTimer=useRef(null);const [csvResult,setCsvResult]=useState(null);const [prf,setPrf]=useState({code:"",type:"percent",value:0,minOrder:0,active:true});
  const trackingTimers=useRef({});const stockTimers=useRef({});const pendingStock=useRef({});const busyIds=useRef({});const productsRef=useRef([]);
  const [now,setNow]=useState(Date.now());const [openEvents,setOpenEvents]=useState({});const [selOver,setSelOver]=useState({});const [bulkRes,setBulkRes]=useState(null);const [bulkBusy,setBulkBusy]=useState(false);
  const [prepRes,setPrepRes]=useState(null);const [saveMarks,setSaveMarks]=useState({});const [histFor,setHistFor]=useState(null); // null = product list, "all" or a product id
  useEffect(()=>{setAdminTokenSource(getAdminIdToken);return()=>setAdminTokenSource(null);},[]);
  useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),60000);return()=>clearInterval(t);},[]);
  useEffect(()=>()=>{Object.values(trackingTimers.current).forEach(clearTimeout);Object.values(stockTimers.current).forEach(clearTimeout);Object.values(markTimers.current).forEach(clearTimeout);},[]);
  useEffect(()=>{productsRef.current=products;},[products]);
  const [noDrag,setNoDrag]=useState(false);const [dragIdx,setDragIdx]=useState(null);const [dragOverIdx,setDragOverIdx]=useState(null);
  const [pSearch,setPSearch]=useState("");const [pSort,setPSort]=useState("order");const [pCatFilter,setPCatFilter]=useState("all");const [pArch,setPArch]=useState(false);const [undo,setUndo]=useState(null);const undoTimer=useRef(null);
  
  useEffect(()=>{
    const unsubs=[];
    unsubs.push(subscribeProducts(prods=>{setProducts(prods);setLoaded(true);}));
    unsubs.push(subscribeOrders(ords=>{setOrders(ords);}));
    unsubs.push(subscribePromos(prs=>{setPromos(prs);}));
    unsubs.push(subscribeCategories(cats=>{const m={};Object.entries(cats).forEach(([id,d])=>{m[id]=d.nameKo||d;});setCategories(m);}));
    return()=>unsubs.forEach(u=>u());
  },[]);

  const noti=(m,isErr)=>{setNotif(m);setNotifErr(!!isErr);if(notiTimer.current)clearTimeout(notiTimer.current);notiTimer.current=setTimeout(()=>setNotif(""),isErr?9000:3000);};
  const errTxt=e=>e&&e.message?` (${e.message})`:"";
  const failMsg=(what,e)=>noti(`${what} 실패 — 저장되지 않았습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.${errTxt(e)}`,true);
  const sales=useMemo(()=>salesSummary(orders,now),[orders,now]);const submittedCount=useMemo(()=>orders.filter(o=>o.status==="payment_submitted").length,[orders]);
  
  const overdue=useMemo(()=>orders.filter(o=>isOverdue(o,now)).sort((a,b)=>(toMs(a.payDeadline)||0)-(toMs(b.payDeadline)||0)),[orders,now]);
  const cleanup=useMemo(()=>orders.filter(needsCleanup).sort((a,b)=>(toMs(a.createdAt)||0)-(toMs(b.createdAt)||0)),[orders]);
  const heldMap=useMemo(()=>heldByOrders(orders),[orders]);
  const liveProducts=useMemo(()=>products.filter(p=>!p.archived),[products]);
  const exportCSV=()=>{const s=orders.filter(o=>o.status==="confirmed"||o.status==="preparing");if(!s.length){noti("배송할 주문이 없습니다");return;}const csv=shippingCsv(s);const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download=`novo_shipping_${laDay(Date.now())}.csv`;a.click();noti(`${s.length}건 CSV 다운로드`);};
  const pName=pr=>pr?.nameKo||pr?.nameEn||pr?.id;
  // Archive = hidden from the customers and from the normal list (and turned off); it can come back. Delete only for products no order ever mentioned.
  const archiveProduct=async(pr,archived)=>{try{await adminProductSave(pr.id,archived?{archived:true,active:false}:{archived:false});showUndo(archived?`"${pName(pr)}" 보관함으로 옮겼어요 (손님 화면에서 숨겨졌어요)`:`"${pName(pr)}" 복원했어요. 판매하려면 ‘수정’에서 판매 중으로 켜 주세요`,()=>archiveProduct(pr,!archived));}catch(e){noti(`제품 ${archived?"보관":"복원"} 실패 — 바뀌지 않았습니다. ${errKo(e)}`,true);}};
  const askDeleteProduct=pr=>{if(!canDeleteProduct(pr,orders)){noti("주문 이력이 있는 상품은 삭제할 수 없어요. 보관만 가능해요",true);return;}setAsk({title:"상품을 삭제할까요?",body:`“${pName(pr)}” — 주문 이력이 없는 보관 상품이라 삭제할 수 있어요. 되돌릴 수 없어요.`,ok:"네, 삭제",cancel:"그만두기",danger:true,onOk:async()=>{try{await deleteProduct(pr.id);noti("상품을 삭제했어요");}catch(e){noti(`제품 삭제 실패 — 삭제되지 않았습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.${errTxt(e)}`,true);}}});};
  // Every order change goes to the server (it checks the status, moves the stock and writes the history). Returns true when it went through.
  const runOrder=async(o,orderAction,payload)=>{try{await adminApi("order",{orderId:o._docId,orderAction,...(payload?{payload}:{})});return {ok:true};}catch(e){return {ok:false,error:e};}};
  const handleOrderAction=async(o,orderAction,label,payload)=>{
    if(busyIds.current[o._docId])return;busyIds.current[o._docId]=true;
    try{
      if(orderAction==="ship"&&trackingTimers.current[o._docId]){clearTimeout(trackingTimers.current[o._docId]);delete trackingTimers.current[o._docId];}
      const r=await runOrder(o,orderAction,payload);
      if(!r.ok){noti(`${o.orderNum||"주문"} 처리 실패 — 변경되지 않았습니다. ${errKo(r.error)}`,true);return false;}
      const held=o.stockDeducted===true;
      const note=orderAction==="cancel"?(held?" · 재고 되돌림":" · 재고는 원래 잡혀 있지 않았어요"):orderAction==="confirm"&&o.stockDeducted===false?" · 재고를 새로 잡음":orderAction==="revive"?" · 재고를 다시 잡음":"";
      noti(`→ ${label}${note}`);
      return true;
    }finally{delete busyIds.current[o._docId];}
  };
  const mark=(set,key,v,ms)=>{set(p=>({...p,[key]:v}));if(markTimers.current[key])clearTimeout(markTimers.current[key]);if(ms)markTimers.current[key]=setTimeout(()=>set(p=>{const n={...p};delete n[key];return n;}),ms);};
  const handleTrackingUpdate=(o,val)=>{const docId=o._docId;setOrders(prev=>prev.map(x=>x._docId===docId?{...x,trackingNum:val}:x));mark(setTrkMark,docId,"saving");if(trackingTimers.current[docId])clearTimeout(trackingTimers.current[docId]);trackingTimers.current[docId]=setTimeout(async()=>{delete trackingTimers.current[docId];const r=await runOrder(o,"setTracking",{trackingNum:val});if(r.ok)mark(setTrkMark,docId,"saved",2500);else mark(setTrkMark,docId,"err");if(!r.ok)noti(`트래킹 번호 저장 실패 — 저장되지 않았습니다. 화면에 보이는 번호는 저장된 것이 아닙니다. ${errKo(r.error)}`,true);},800);};
  // Stock: the server adds a delta to what is stored (an order taking stock at the same moment is never overwritten). Typed numbers and +/- are turned into deltas; quick clicks are added up and sent once.
  const handleStockChange=(pid,val,variant)=>{
    const p=productsRef.current.find(x=>x.id===pid);if(!p)return;
    const cur=variant!=null?Number((p.variants||[]).find(v=>v.label===variant)?.stock)||0:Number(p.stock)||0;
    const target=Math.max(0,Math.floor(Number(val)||0));const delta=target-cur;if(delta===0)return;
    const key=`${pid}\u0000${variant??""}`;
    const setLocal=n=>setProducts(prev=>prev.map(x=>x.id!==pid?x:variant!=null?{...x,variants:(x.variants||[]).map(v=>v.label===variant?{...v,stock:Math.max(0,(Number(v.stock)||0)+n)}:v)}:{...x,stock:Math.max(0,(Number(x.stock)||0)+n)}));
    setLocal(delta);mark(setStockMark,key,"saving");pendingStock.current[key]=(pendingStock.current[key]||0)+delta;
    if(stockTimers.current[key])clearTimeout(stockTimers.current[key]);
    stockTimers.current[key]=setTimeout(async()=>{const d=pendingStock.current[key];delete pendingStock.current[key];delete stockTimers.current[key];if(!d)return;
      try{await adminApi("stock",{productId:pid,...(variant!=null?{variant}:{}),delta:d});mark(setStockMark,key,"saved",2500);}catch(e){setLocal(-d);mark(setStockMark,key,"err",6000);noti(`재고 변경 실패 — 변경되지 않았습니다. ${errKo(e)}`,true);}},500);
  };
  const handleSavePromo=async()=>{if(!prf.code){noti("코드를 입력하세요",true);return;}try{if(editPrCode)await updatePromo(prf.code,{...prf});else await addPromo({...prf});noti(editPrCode?"수정 완료":"추가 완료");setShowPrF(false);}catch(e){failMsg("프로모션 저장",e);}};
  // 트래킹 CSV: 한 번의 서버 호출로 보냅니다. 서버가 주문마다 현재 상태를 보고 정합니다.
  //  confirmed/preparing → 번호 저장 + shipped / shipped·delivered → 상태 유지, 번호만 갱신 / 그 외 → 건너뜀
  const handleTrackingCSV=async(file)=>{
    if(!file)return;
    let text;try{text=await file.text();}catch(e){noti("CSV 파일을 읽지 못했습니다 — 아무것도 변경되지 않았습니다"+errTxt(e),true);return;}
    const lines=text.split("\n").map(l=>l.split(",").map(c=>c.trim().replace(/^"|"$/g,"")));
    if(lines.length<2){noti("CSV 데이터가 없습니다 (아무것도 변경되지 않았습니다)",true);return;}
    const headers=lines[0].map(h=>h.toLowerCase());const orderIdx=headers.findIndex(h=>h.includes("order")&&!h.includes("code"));const trackIdx=headers.findIndex(h=>h.includes("track"));
    if(orderIdx===-1||trackIdx===-1){noti("Order Number 또는 Tracking Number 컬럼을 찾을 수 없습니다 (아무것도 변경되지 않았습니다)",true);return;}
    const rows=[];
    for(let i=1;i<lines.length;i++){const row=lines[i];if(!row||row.length<=Math.max(orderIdx,trackIdx))continue;const orderNum=row[orderIdx]?.trim();const trackingNum=row[trackIdx]?.trim();if(!orderNum||!trackingNum)continue;rows.push({orderNum,trackingNum});}
    if(!rows.length){noti("올릴 줄이 없습니다 (아무것도 변경되지 않았습니다)",true);return;}
    const res={shipped:[],tracked:[],same:[],unpaid:[],cancelled:[],unknown:[],noMatch:[],failed:[],other:[]};
    let failErr=null;
    for(let i=0;i<rows.length;i+=500){
      const chunk=rows.slice(i,i+500);
      try{
        const r=await adminApi("tracking",{rows:chunk});
        for(const m of r.matched||[]){if(m.kind==="shipped")res.shipped.push(m.orderNum);else if(m.kind==="tracking_updated")res.tracked.push(m.orderNum);else res.same.push(m.orderNum);}
        for(const k of r.skipped||[]){
          const st=orders.find(o=>o.orderNum===k.orderNum)?.status;
          if(k.reason==="not_found")res.noMatch.push(k.orderNum);
          else if(k.reason==="bad_transition"&&(st==="pending_payment"||st==="payment_submitted"))res.unpaid.push(k.orderNum);
          else if(k.reason==="bad_transition"&&st==="cancelled")res.cancelled.push(k.orderNum);
          else res.other.push(`${k.orderNum} (${skipReasonKo(k.reason)})`);
        }
      }catch(e){failErr=e;chunk.forEach(c=>res.failed.push(c.orderNum));}
    }
    if(failErr)noti(`일부 줄을 서버에 보내지 못했습니다. ${errKo(failErr)}`,true);
    setCsvResult(res);
  };
  const handleDeletePromo=async code=>{if(!window.confirm(`프로모션 코드 "${code}"를 삭제하시겠습니까?\n삭제하면 되돌릴 수 없습니다.`))return;try{await deletePromo(code);noti("삭제 완료");}catch(e){noti(`프로모션 삭제 실패 — 삭제되지 않았습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.${errTxt(e)}`,true);}};
  const handleSaveCategory=async()=>{if(!catForm.id||!catForm.nameKo){noti("ID와 이름을 입력하세요",true);return;}if(!editCatId&&categories[catForm.id]){noti("이미 존재하는 ID입니다",true);return;}try{await saveCategory(catForm.id,{nameKo:catForm.nameKo,nameEn:catForm.nameEn||catForm.id});noti(editCatId?"카테고리 수정 완료":"카테고리 추가 완료");setShowCatF(false);}catch(e){failMsg("카테고리 저장",e);}};
  const handleDeleteCategory=async id=>{if(products.some(p=>p.category===id)){noti("해당 카테고리에 제품이 있어 삭제할 수 없습니다 (삭제되지 않았습니다)",true);return;}if(!window.confirm(`카테고리 "${categories[id]||id}"를 삭제하시겠습니까?\n삭제하면 되돌릴 수 없습니다.`))return;try{await deleteCategory(id);noti("카테고리 삭제 완료");}catch(e){noti(`카테고리 삭제 실패 — 삭제되지 않았습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.${errTxt(e)}`,true);}};
  const fmtTime=ms=>ms?new Date(ms).toLocaleString("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"";
  const handleBulkCancel=async()=>{
    const list=overdue.filter(o=>selOver[o._docId]);if(!list.length){noti("취소할 주문을 먼저 선택해 주세요",true);return;}
    if(!window.confirm(`Venmo와 Zelle에서 입금이 없는 것을 확인하셨나요?\n\n선택한 ${list.length}건을 취소하고, 잡아 두었던 재고를 되돌립니다.`))return;
    setBulkBusy(true);const res={ok:[],fail:[]};
    for(const o of list){if(busyIds.current[o._docId]){res.fail.push(`${o.orderNum} (다른 처리 중)`);continue;}busyIds.current[o._docId]=true;try{const r=await runOrder(o,"cancel");if(r.ok)res.ok.push(o.orderNum);else res.fail.push(`${o.orderNum} (${errKo(r.error)})`);}finally{delete busyIds.current[o._docId];}}
    setBulkBusy(false);setSelOver({});setBulkRes(res);
  };
  const copyLink=async o=>{const url=`${window.location.origin}/o/${o.token}`;try{await navigator.clipboard.writeText(url);noti("링크를 복사했어요 — 주문에 적힌 연락처로만 보내세요");}catch{window.prompt("아래 링크를 복사하세요 (주문에 적힌 연락처로만 보내세요)",url);}};
  const reissueLink=async (o,confirmed)=>{
    if(!confirmed&&!window.confirm(`${o.orderNum} 링크를 새로 만들까요?\n\n예전 링크는 더 이상 열리지 않습니다. 손님에게 새 링크를 다시 보내야 해요.`))return;
    if(busyIds.current[o._docId])return;busyIds.current[o._docId]=true;
    try{const r=await adminApi("order",{orderId:o._docId,orderAction:"reissueLink"});if(!r||!r.token){noti("링크 새로 만들기 실패 — 서버가 새 링크를 주지 않았습니다",true);return;}
      const url=`${window.location.origin}/o/${r.token}`;try{await navigator.clipboard.writeText(url);noti("새 링크를 만들어 복사했어요 — 예전 링크는 닫혔어요. 주문에 적힌 연락처로만 보내세요");}catch{window.prompt("새 링크입니다. 복사하세요 (예전 링크는 닫혔어요)",url);}
    }catch(e){noti(`링크 새로 만들기 실패 — 변경되지 않았습니다. ${errKo(e)}`,true);}finally{delete busyIds.current[o._docId];}};
  const confirmCancel=o=>{const held=o.stockDeducted===true;if(window.confirm(`${o.orderNum} 주문을 취소하시겠습니까? ${held?"잡아 두었던 재고가 되돌아갑니다.":o.stockDeducted===false?"이 주문은 재고를 잡고 있지 않아 재고는 그대로입니다.":"예전 주문이라 재고가 빠졌는지 기록이 없으면 취소되지 않을 수 있습니다."}`))handleOrderAction(o,"cancel",`${o.orderNum} → 취소`);};
  // New order screens: they call the same server actions as before (handleOrderAction / runOrder); only the buttons and sheets are new.
  const approve=(o,direct)=>setAsk({title:direct?"입금을 직접 확인했나요?":"입금을 확인했나요?",body:"Venmo·Zelle 앱에서 아래 입금이 보이는지 확인해 주세요.",big:<><b style={{fontSize:20}}>{money(o.total)}</b><br/>{o.senderName?<>보낸 사람 <b>{o.senderName}</b>{o.paymentMethod?` (${o.paymentMethod})`:""}</>:"보낸 사람 이름이 없어요"}<br/><span style={{fontSize:12,color:C.tLight}}>{o.orderNum} · {o.customer?.name}</span></>,ok:"네, 승인",cancel:"아직이요",color:C.success,onOk:()=>handleOrderAction(o,"confirm",`${o.orderNum} → ${direct?"결제 확인":"결제 승인"}`)});
  const askCancel=o=>{const held=o.stockDeducted===true;setAsk({title:"주문을 취소할까요?",body:`${o.orderNum} · ${o.customer?.name||""} · ${money(o.total)}. ${held?"잡아 두었던 재고가 되돌아갑니다.":o.stockDeducted===false?"이 주문은 재고를 잡고 있지 않아 재고는 그대로입니다.":"예전 주문이라 재고가 빠졌는지 기록이 없으면 취소되지 않을 수 있습니다."}${o.paymentStatus==="submitted"||o.paymentStatus==="confirmed"?" 이미 입금된 주문이면 환불은 따로 해 주셔야 해요.":""}`,ok:"주문 취소",cancel:"닫기",danger:true,onOk:()=>handleOrderAction(o,"cancel",`${o.orderNum} → 취소`)});};
  const nextAct=(o,nx)=>{if(nx.k==="pay")return approve(o);if(nx.k==="prep")return handleOrderAction(o,"prepare",`${o.orderNum} → 준비중`);if(nx.k==="pickdone")return handleOrderAction(o,"deliver",`${o.orderNum} → ${fulfillMethodOf(o)==="irvine"?"배달":"픽업"} 완료`);if(nx.k==="deliver")return handleOrderAction(o,"deliver",`${o.orderNum} → 배송완료`);};
  const reissueAsk=o=>setAsk({title:"링크를 새로 만들까요?",body:`${o.orderNum}: 예전 링크는 더 이상 열리지 않습니다. 손님에게 새 링크를 다시 보내야 해요.`,ok:"새로 만들기",color:C.primary,onOk:()=>reissueLink(o,true)});
  // Archive / delete / note / notice: each goes to the server; the order list refreshes by itself when the server has written the change.
  const showUndo=(text,fn)=>{setUndo({text,fn});if(undoTimer.current)clearTimeout(undoTimer.current);undoTimer.current=setTimeout(()=>setUndo(null),8000);};
  const archiveOrder=async(o,archived)=>{if(busyIds.current[o._docId])return;busyIds.current[o._docId]=true;try{await adminArchiveOrder(o._docId,archived);setOpenOrderId(null);showUndo(`${o.orderNum}: ${archived?"보관함으로 옮겼어요":"보관함에서 꺼냈어요"}`,()=>archiveOrder(o,!archived));}catch(e){noti(`${o.orderNum} ${archived?"보관":"꺼내기"} 실패 — 바뀌지 않았습니다. ${errKo(e)}`,true);}finally{delete busyIds.current[o._docId];}};
  const deleteOrderNow=async o=>{if(busyIds.current[o._docId])return;busyIds.current[o._docId]=true;try{await adminDeleteOrder(o._docId);setOpenOrderId(null);noti(`${o.orderNum}: 완전히 삭제했어요`);}catch(e){noti(`${o.orderNum} 삭제 실패 — 삭제되지 않았습니다. ${errKo(e)}`,true);}finally{delete busyIds.current[o._docId];}};
  const askDelete=o=>setAsk({title:"완전 삭제할까요?",body:`${o.orderNum} · ${o.customer?.name||""} — 돈을 받지 않고 취소된 주문이라 삭제할 수 있어요. 보기 싫기만 하다면 “보관”을 추천해요.`,ok:"삭제 계속",cancel:"그만두기",danger:true,onOk:()=>{setAsk({title:"정말 삭제합니다",body:`${o.orderNum}을(를) 지우면 주문과 기록이 함께 사라지고 되돌릴 수 없어요.`,ok:"네, 완전 삭제",cancel:"그만두기",danger:true,onOk:()=>deleteOrderNow(o)});return {keep:true};}});
  const openNotice=(o,kind)=>{if(!noticeAllowed(o,kind)){noti(kind==="pay"?"입금 안내는 아직 입금 전인 주문에만 보낼 수 있어요":"발송 안내는 결제 확인 후 발송 전 주문에만 보낼 수 있어요",true);return;}setMsg({o,kind});};
  const cancelRefund=async(o,refundId)=>{try{await adminApi("refundCancel",{orderId:o._docId,refundId});noti(`${o.orderNum}: 환불 기록을 취소했어요`);}catch(e){noti(`${o.orderNum} 환불 기록 취소 실패 — 바뀌지 않았습니다. ${errKo(e)}`,true);}};
  const orderActions={openRefund:(o,init)=>setRefundFor({...init,id:o._docId}),cancelRefund,saveNote:(o,v)=>adminSetNote(o._docId,v),archive:archiveOrder,askDelete,act:handleOrderAction,ask:setAsk,approve,askCancel,next:nextAct,copyLink,reissue:reissueAsk,trackingChange:handleTrackingUpdate,trkMark,openMsg:openNotice,renderEvents:o=><OrderEvents orderId={o._docId}/>};
  // Several parcels: the usual "ship" action (tracking number + status) for each order, one after another. A failure on one order never stops the rest.
  const runBulkShip=async rows=>{const res={ok:[],fail:[]};for(const {o,trackingNum} of rows){if(busyIds.current[o._docId]){res.fail.push({orderNum:o.orderNum,why:"다른 처리 중이에요"});continue;}busyIds.current[o._docId]=true;try{if(trackingTimers.current[o._docId]){clearTimeout(trackingTimers.current[o._docId]);delete trackingTimers.current[o._docId];}const r=await runOrder(o,"ship",{trackingNum});if(r.ok)res.ok.push(o.orderNum);else res.fail.push({orderNum:o.orderNum,why:errKo(r.error)});}finally{delete busyIds.current[o._docId];}}return res;};
  const openBulk=ids=>{setBulkIds(ids);setOSub("bulk");};
  // Several orders "start preparing": one question, then the usual server action for each order, one after another.
  const askBulkPrep=(ids,done)=>{
    const {go,skip}=prepTargets(orders,ids);if(!go.length){noti("준비를 시작할 수 있는(결제 확인) 주문이 없어요",true);return;}
    setAsk({title:`${go.length}건 준비를 시작할까요?`,body:`${skip?`이미 준비 중인 ${skip}건은 그대로 둬요. `:""}한 건씩 차례로 처리해요. 잘못 눌러도 이전 단계로 되돌릴 수 있어요.`,ok:"네, 준비 시작",color:C.primary,onOk:async()=>{
      const res={ok:[],fail:[]};
      for(const o of go){if(busyIds.current[o._docId]){res.fail.push({orderNum:o.orderNum,why:"다른 처리 중이에요"});continue;}busyIds.current[o._docId]=true;try{const r=await runOrder(o,"prepare");if(r.ok)res.ok.push(o.orderNum);else res.fail.push({orderNum:o.orderNum,why:errKo(r.error)});}finally{delete busyIds.current[o._docId];}}
      setPrepRes(res);done();
    }});
  };
  // Price / sale price / on-sale switch in the product list: saved through productSave so the change is in the history.
  const quickSave=async(p,patch)=>{
    const key=`p:${p.id}`;mark(setSaveMarks,key,"saving");
    try{await adminProductSave(p.id,patch);mark(setSaveMarks,key,"saved",3000);}
    catch(e){mark(setSaveMarks,key,"err",8000);noti(`${p.nameKo||p.nameEn||p.id} 저장 실패 — 바뀌지 않았습니다. ${errKo(e)}`,true);}
  };
  const goTo=({tab:t,orderId,sub,screen,low})=>{if(screen){setTab(screen);if(low!=null)setLowOnly(low);return;}setTab("orders");setOSub(sub||"list");setSearch("");setOMeth("all");if(t)setOTab(t);setOpenOrderId(orderId||null);};
  const getOrderDate=o=>{if(o.createdAt?.toDate)return o.createdAt.toDate().toLocaleDateString("ko-KR");if(o.createdAt)return new Date(o.createdAt).toLocaleDateString("ko-KR");return"";};
  const openProductForm=product=>{const init=product?{...product}:{id:`p${Date.now()}`,category:Object.keys(categories)[0]||"babyfood",brand:"",nameEn:"",nameKo:"",price:0,stock:0,image:"📦",sale:false,salePrice:0,active:true,media:[],tiered:[],descKo:"",descEn:"",tags:[],variants:[]};setPfInitial(init);setEditPid(product?product.id:null);setShowPF(true);};
  const handleProductDone=(message,isWarn)=>{setShowPF(false);noti(message,isWarn);};

  return (
    <div style={{fontFamily:"'DM Sans',sans-serif",background:C.bg,minHeight:"100vh"}}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=DM+Serif+Display&display=swap" rel="stylesheet"/>
      <style>{`@keyframes si{from{transform:translateX(100px);opacity:0}to{transform:translateX(0);opacity:1}}input:focus,select:focus,textarea:focus{border-color:#2D5A3D!important}@media(max-width:600px){.novo-admin-content{padding:12px 12px 96px!important}}.novo-legacy button,.novo-legacy-btns button,.novo-legacy-btns label{min-height:44px}.novo-legacy input[type=checkbox]{width:24px;height:24px}@media(max-width:899px){.novo-legacy select,.novo-legacy input:not([type=checkbox]):not([type=file]):not([type=range]):not([type=radio]){min-height:44px}}`}</style>
      {notif&&<div role={notifErr?"alert":"status"} style={{position:"fixed",top:16,right:16,maxWidth:"min(380px,calc(100vw - 32px))",background:notifErr?C.danger:C.primary,color:"#FFF",padding:"12px 20px",borderRadius:10,fontSize:13,fontWeight:600,zIndex:2000,boxShadow:"0 4px 20px rgba(0,0,0,.2)",animation:"si .3s ease",lineHeight:1.4}}>{notifErr?"✕":"✓"} {notif}</div>}
      <div style={{background:"#1B2A3D",padding:wide?"12px 20px":"8px 12px",display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}><div style={{display:"flex",alignItems:"center",gap:10,minWidth:0}}><span style={{fontSize:20}}>🌿</span><span style={{fontFamily:"'DM Serif Display',serif",color:"#FFF",fontSize:18}}>NOVO MARKET</span><span style={{color:"rgba(255,255,255,.6)",fontSize:12,whiteSpace:"nowrap"}}>{wide?"Admin":SCREEN_TITLE[tab]}</span></div><div style={{display:"flex",alignItems:"center",gap:8}}>{submittedCount>0&&<button onClick={()=>goTo({tab:"submitted"})} aria-label={`입금 확인할 주문 ${submittedCount}건`} style={{background:C.warn,color:"#FFF",border:"none",borderRadius:22,minHeight:44,padding:"0 14px",fontSize:13,fontWeight:700,cursor:"pointer",fontFamily:"'DM Sans',sans-serif"}}>💸 입금 확인 {submittedCount}</button>}{wide&&<button onClick={onLogout} style={{...BTNS,minHeight:44,background:"transparent",color:"rgba(255,255,255,.7)",border:"1px solid rgba(255,255,255,.3)"}}>로그아웃</button>}</div></div>
      {wide&&<div style={{background:"#FFF",borderBottom:`1px solid ${C.border}`,display:"flex",overflowX:"auto",padding:"0 12px"}}>{WIDE_TABS.map(t=><button key={t.k} onClick={()=>{if(t.k==="orders"&&tab!=="orders")setOSub("list");setTab(t.k);}} aria-current={tab===t.k?"page":undefined} style={{padding:"14px 16px",minHeight:48,border:"none",background:"none",cursor:"pointer",fontSize:14,fontWeight:tab===t.k?700:500,color:tab===t.k?C.primary:C.tLight,borderBottom:tab===t.k?`3px solid ${C.primary}`:"3px solid transparent",fontFamily:"'DM Sans',sans-serif",whiteSpace:"nowrap"}}>{t.i} {t.l}{t.k==="today"&&submittedCount>0&&<span style={{marginLeft:6,background:C.danger,color:"#FFF",borderRadius:9,fontSize:11,fontWeight:700,padding:"1px 6px"}}>{submittedCount}</span>}</button>)}</div>}
      <div className="novo-admin-content" style={{padding:wide?20:"12px 12px 96px",maxWidth:wide?1100:640,margin:"0 auto"}}>
        {!loaded&&<div style={{textAlign:"center",padding:"60px 0",color:C.tLight}}><div style={{fontSize:40,marginBottom:12}}>⏳</div><div>Firebase 데이터 로딩 중...</div></div>}

        {loaded&&tab==="today"&&<TodayView orders={orders} products={liveProducts} now={now} sales={sales} go={goTo}/>}

        {loaded&&tab==="orders"&&<div><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,flexWrap:"wrap",gap:10}}>{wide?<h2 style={{fontFamily:"'DM Serif Display',serif",fontSize:24,margin:0}}>📦 주문 관리</h2>:<span/>}<div className="novo-legacy-btns" style={{display:"flex",gap:8,flexWrap:"wrap"}}><button onClick={exportCSV} style={BTN}>📄 배송 CSV</button><label style={{...BTN,background:"#8E44AD",cursor:"pointer",display:"inline-flex",alignItems:"center",gap:4}}>📥 트래킹 CSV 업로드<input type="file" accept=".csv,.xlsx,.xls" style={{display:"none"}} onChange={e=>{handleTrackingCSV(e.target.files[0]);e.target.value="";}}/></label></div></div>
        {csvResult&&(()=>{
          const r=csvResult;const skipN=r.unpaid.length+r.cancelled.length+r.unknown.length+r.other.length;const bad=skipN+r.noMatch.length+r.failed.length>0;
          const sum=[[`🚚 발송 처리 ${r.shipped.length}건`,r.shipped.length>0],[`✏️ 송장만 갱신 ${r.tracked.length}건`,r.tracked.length>0],[`➖ 변경 없음 ${r.same.length}건`,false],[`⏭ 건너뜀 ${skipN}건`,skipN>0],[`❓ 일치하는 주문 없음 ${r.noMatch.length}건`,r.noMatch.length>0],[`⚠ 저장 실패 ${r.failed.length}건`,r.failed.length>0]];
          const grp=[["결제 확인 전이라 건너뜀",r.unpaid,"결제를 확인한 뒤 다시 올려 주세요."],["취소된 주문이라 건너뜀",r.cancelled,""],["알 수 없는 상태라 건너뜀",r.unknown,""],["그 밖의 이유로 건너뜀",r.other,""],["CSV에 있지만 일치하는 주문 없음",r.noMatch,"주문 번호를 확인해 주세요."],["저장 실패 — 변경되지 않았습니다",r.failed,"인터넷 연결을 확인하고 다시 시도해 주세요."]].filter(g=>g[1].length>0);
          return <div role={bad?"alert":"status"} style={{background:"#FFF",borderRadius:12,padding:16,marginBottom:14,border:`1px solid ${C.border}`,borderLeft:`4px solid ${bad?C.danger:C.success}`}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,marginBottom:10}}><div style={{fontWeight:700,fontSize:14}}>📥 트래킹 CSV 업로드 결과</div><button onClick={()=>setCsvResult(null)} aria-label="결과 닫기" style={{...BTNS,background:"transparent",color:C.tLight,border:`1px solid ${C.border}`,flexShrink:0}}>✕ 닫기</button></div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:grp.length?12:0}}>{sum.map(([l,hi],i)=><span key={i} style={{fontSize:12,fontWeight:600,padding:"4px 10px",borderRadius:14,background:hi?C.pLight:C.bg,color:hi?C.primary:C.tLight}}>{l}</span>)}</div>
            {grp.map(([l,list,hint],i)=><div key={i} style={{background:C.dLight,borderRadius:8,padding:"8px 12px",marginTop:i?8:0}}><div style={{fontSize:12,fontWeight:700,color:C.danger,marginBottom:4}}>{l} ({list.length}건){hint&&<span style={{fontWeight:500,color:C.tLight}}> · {hint}</span>}</div><div style={{fontSize:12,fontWeight:600,lineHeight:1.7,wordBreak:"break-all"}}>{list.join(", ")}</div></div>)}
            {skipN+r.failed.length>0&&<div style={{fontSize:11,color:C.tLight,marginTop:10}}>건너뛴 주문과 저장 실패한 주문은 아무것도 변경되지 않았습니다.</div>}
          </div>;
        })()}
        {bulkRes&&<div role={bulkRes.fail.length?"alert":"status"} style={{background:"#FFF",borderRadius:12,padding:16,marginBottom:14,border:`1px solid ${C.border}`,borderLeft:`4px solid ${bulkRes.fail.length?C.danger:C.success}`}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,marginBottom:8}}><div style={{fontWeight:700,fontSize:14}}>⏰ 기한 지난 주문 취소 결과</div><button onClick={()=>setBulkRes(null)} aria-label="결과 닫기" style={{...BTNS,background:"transparent",color:C.tLight,border:`1px solid ${C.border}`,flexShrink:0}}>✕ 닫기</button></div>
          <div style={{fontSize:13,marginBottom:bulkRes.fail.length?8:0}}>✓ 취소하고 재고 되돌림 {bulkRes.ok.length}건{bulkRes.fail.length>0&&` · ⚠ 실패 ${bulkRes.fail.length}건`}</div>
          {bulkRes.fail.length>0&&<div style={{background:C.dLight,borderRadius:8,padding:"8px 12px",fontSize:12,lineHeight:1.7}}>{bulkRes.fail.map((f,i)=><div key={i}>{f}</div>)}<div style={{color:C.tLight,marginTop:4}}>실패한 주문은 변경되지 않았습니다.</div></div>}
        </div>}
        {prepRes&&<div role={prepRes.fail.length?"alert":"status"} style={{background:"#FFF",borderRadius:12,padding:16,marginBottom:14,border:`1px solid ${C.border}`,borderLeft:`4px solid ${prepRes.fail.length?C.danger:C.success}`}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,marginBottom:6}}><div style={{fontWeight:700,fontSize:14}}>준비 시작 결과</div><button onClick={()=>setPrepRes(null)} aria-label="결과 닫기" style={{...BTNS,minHeight:44,background:"transparent",color:C.tLight,border:`1px solid ${C.border}`,flexShrink:0}}>✕ 닫기</button></div>
          <div style={{fontSize:13}}>✓ 준비 시작 {prepRes.ok.length}건{prepRes.fail.length>0&&` · ⚠ 실패 ${prepRes.fail.length}건`}</div>
          {prepRes.ok.length>0&&<div style={{fontSize:12,color:C.tLight,marginTop:4,overflowWrap:"anywhere"}}>{prepRes.ok.join(", ")}</div>}
          {prepRes.fail.length>0&&<div style={{background:C.dLight,borderRadius:8,padding:"8px 12px",marginTop:8,fontSize:13,lineHeight:1.7}}>{prepRes.fail.map((f,i)=><div key={i}><b>{f.orderNum}</b> — {f.why}</div>)}<div style={{color:C.tLight}}>실패한 주문은 바뀌지 않았어요.</div></div>}
        </div>}
        {(overdue.length>0||cleanup.length>0)&&oSub==="list"&&<button onClick={()=>setShowClean(v=>!v)} aria-expanded={showClean} style={{...BTN,minHeight:44,width:"100%",marginBottom:12,background:"#FFF",color:C.text,border:`1px solid ${overdue.length?C.danger+"88":C.warn+"88"}`,textAlign:"left",display:"flex",alignItems:"center",gap:8,fontSize:13}}><span style={{flex:1}}>{overdue.length>0&&`⏰ 재고 잡힌 채 입금 기한(24시간) 지남 ${overdue.length}건`}{overdue.length>0&&cleanup.length>0&&" · "}{cleanup.length>0&&`🧹 정리 필요 ${cleanup.length}건`}</span><span style={{color:C.tLight}}>{showClean?"닫기 ▴":"열기 ▾"}</span></button>}
        {showClean&&oSub==="list"&&<div className="novo-legacy">
        {overdue.length>0&&<div style={{background:"#FFF",borderRadius:12,padding:16,marginBottom:14,border:`1px solid ${C.danger}55`,borderLeft:`4px solid ${C.danger}`}}>
          <div style={{fontWeight:700,fontSize:15,marginBottom:4}}>⏰ 입금 기한(24시간) 지남 · 재고 잡힘 ({overdue.length}건)</div>
          <div style={{fontSize:12,color:C.tLight,marginBottom:10}}>입금 기한(주문 후 24시간)이 지났는데 재고를 잡고 있는 주문이에요. Venmo와 Zelle에서 입금이 없는 것을 확인한 뒤 취소하면 재고가 돌아옵니다.</div>
          {overdue.map(o=><label key={o._docId} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0",borderTop:`1px solid ${C.border}`,cursor:"pointer",flexWrap:"wrap"}}><input type="checkbox" checked={!!selOver[o._docId]} onChange={e=>setSelOver(p=>({...p,[o._docId]:e.target.checked}))}/><span style={{fontWeight:700,color:C.primary}}>{o.orderNum}</span><span style={{fontSize:12}}>{o.customer?.name}</span><span style={{fontSize:12,fontWeight:600}}>${(o.total||0).toFixed(2)}</span><span style={{fontSize:11,color:C.danger}}>기한 {fmtTime(toMs(o.payDeadline))} · {ageText(toMs(o.payDeadline),now)} 지남</span><span style={{fontSize:11,color:C.tLight}}>{(o.items||[]).map(i=>`${i.name} ×${i.qty}`).join(", ")}</span></label>)}
          <div style={{display:"flex",gap:8,marginTop:10,flexWrap:"wrap"}}><button onClick={()=>setSelOver(Object.fromEntries(overdue.map(o=>[o._docId,true])))} style={{...BTNS,background:"transparent",color:C.primary,border:`1px solid ${C.primary}`}}>전체 선택</button><button onClick={handleBulkCancel} disabled={bulkBusy||!overdue.some(o=>selOver[o._docId])} style={{...BTNS,background:C.danger,opacity:bulkBusy||!overdue.some(o=>selOver[o._docId])?0.5:1}}>{bulkBusy?"취소하는 중…":"취소하고 재고 돌려놓기"}</button></div>
        </div>}
        {cleanup.length>0&&<div style={{background:"#FFF",borderRadius:12,padding:16,marginBottom:14,border:`1px solid ${C.warn}66`,borderLeft:`4px solid ${C.warn}`}}>
          <div style={{fontWeight:700,fontSize:15,marginBottom:4}}>🧹 정리 필요 ({cleanup.length}건)</div>
          <div style={{fontSize:12,color:C.tLight,marginBottom:10}}>재고를 잡고 있는지 확실하지 않은 진행 중 주문이에요 (예전 방식으로 받은 주문). 하나씩 골라 주세요.</div>
          {cleanup.map(o=><div key={o._docId} style={{padding:"10px 0",borderTop:`1px solid ${C.border}`}}>
            <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:4}}><span style={{fontWeight:700,color:C.primary}}>{o.orderNum}</span><span style={{fontSize:10,fontWeight:700,padding:"3px 8px",borderRadius:6,background:STATUS[o.status]?.bg,color:STATUS[o.status]?.color}}>{STATUS[o.status]?.label}</span><span style={{fontSize:12}}>{o.customer?.name}</span><span style={{fontSize:12,fontWeight:600}}>${(o.total||0).toFixed(2)}</span><span style={{fontSize:11,color:C.tLight}}>{getOrderDate(o)}</span></div>
            <div style={{fontSize:12,color:C.tLight,marginBottom:2}}>{(o.items||[]).map(i=>`${i.name} ×${i.qty}`).join(", ")}</div>
            <div style={{fontSize:12,marginBottom:6}}>{cleanupReason(o)}</div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
              {cleanupKind(o)==="no"&&<button onClick={()=>{if(window.confirm(`${o.orderNum}: 지금 재고를 잡을까요? ${o.status==="pending_payment"?"입금 기한이 24시간 새로 시작됩니다. ":""}재고가 모자라면 잡히지 않습니다.`))handleOrderAction(o,"hold",`${o.orderNum} → 재고 잡음`);}} style={{...BTNS,background:C.primary}}>🔒 재고 잡기</button>}
              {cleanupKind(o)==="unknown"&&<button onClick={()=>{if(window.confirm(`${o.orderNum}: 이 주문의 재고는 이미 빠져 있다고 표시할까요? (재고 수는 바뀌지 않고, 이후 취소하면 재고가 되돌아갑니다)`))handleOrderAction(o,"markHeld",`${o.orderNum} → 재고 이미 빠져 있음`);}} style={{...BTNS,background:"#2980B9"}}>✓ 이미 빠져 있음</button>}
              {cleanupKind(o)==="unknown"&&<button onClick={()=>{if(window.confirm(`${o.orderNum}: 이 주문의 재고는 아직 빠지지 않았다고 표시할까요? (재고 수는 바뀌지 않아요)`))handleOrderAction(o,"markNotHeld",`${o.orderNum} → 재고 아직 안 빠짐`);}} style={{...BTNS,background:"#8E44AD"}}>✗ 아직 안 빠짐</button>}
              <button onClick={()=>confirmCancel(o)} style={{...BTNS,background:"#95A5A6"}}>✕ 취소</button>
            </div>
          </div>)}
        </div>}
        </div>}
        {oSub==="pack"&&<PackView orders={orders} now={now} packed={packed} setPacked={setPacked} onBack={()=>setOSub("list")} onBulk={openBulk}/>}
        {oSub==="bulk"&&<BulkShipView orders={orders} ids={bulkIds} onBack={()=>setOSub("list")} run={runBulkShip} ask={setAsk}/>}
        {oSub==="list"&&<OrdersList orders={orders} now={now} tab={oTab} setTab={setOTab} meth={oMeth} setMeth={setOMeth} q={search} setQ={setSearch} openId={openOrderId} setOpenId={setOpenOrderId} a={orderActions} onPack={()=>setOSub("pack")} onBulk={openBulk} onPrep={askBulkPrep}/>}</div>}

        {loaded&&tab==="products"&&histFor&&<ProductHistory productId={histFor==="all"?null:histFor} products={products} onBack={()=>setHistFor(null)} ask={setAsk} load={adminProductHistory} revert={adminProductRevert}/>}
        {loaded&&tab==="products"&&!histFor&&(()=>{
          const base=[...products].filter(p=>{
            if(!!p.archived!==pArch)return false;
            if(pCatFilter!=="all"&&p.category!==pCatFilter)return false;
            if(!pSearch)return true;
            const q=pSearch.toLowerCase();
            return (p.nameKo||"").toLowerCase().includes(q)||(p.nameEn||"").toLowerCase().includes(q)||(p.brand||"").toLowerCase().includes(q);
          });
          const sorted=base.sort((a,b)=>{
            if(pSort==="order"){const ao=typeof a.order==="number"?a.order:9999;const bo=typeof b.order==="number"?b.order:9999;return ao!==bo?ao-bo:(a.nameKo||"").localeCompare(b.nameKo||"");}
            if(pSort==="name")return(a.nameKo||"").localeCompare(b.nameKo||"");
            if(pSort==="price")return(a.sale?a.salePrice:a.price)-(b.sale?b.salePrice:b.price);
            if(pSort==="priceDesc")return(b.sale?b.salePrice:b.price)-(a.sale?a.salePrice:a.price);
            if(pSort==="stock")return a.stock-b.stock;
            if(pSort==="stockDesc")return b.stock-a.stock;
            return 0;
          });
          const handleDrop=async(e,targetIdx)=>{
            e.preventDefault();
            if(dragIdx===null||dragIdx===targetIdx){setDragIdx(null);setDragOverIdx(null);return;}
            const next=[...sorted];const[moved]=next.splice(dragIdx,1);next.splice(targetIdx,0,moved);
            setDragIdx(null);setDragOverIdx(null);
            try{await reorderProducts(next.map(p=>p.id));noti(`${moved.nameKo}: #${dragIdx+1} → #${targetIdx+1}`);}catch(e){noti(`순서 변경 실패 — 순서가 저장되지 않았습니다. 새로고침해서 확인해 주세요.${errTxt(e)}`,true);}
          };
          // direction indicator
          const getDir=(from,to)=>{
            if(from===null||to===null||from===to)return null;
            const diff=to-from;
            return diff<0?"⬆ 여기 위로":"⬇ 여기 아래로";
          };
          return <div className="novo-legacy">
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
              <h2 style={{fontFamily:"'DM Serif Display',serif",fontSize:24,margin:0}}>{pArch?"🗂 보관한 제품":"🏷️ 제품 관리"}</h2>
              <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button onClick={()=>{setPArch(v=>!v);setPSearch("");setPCatFilter("all");}} style={{...BTN,minHeight:44,background:"#FFF",color:C.text,border:`1px solid ${C.border}`}}>{pArch?"← 제품 목록":`🗂 보관함 ${products.filter(x=>x.archived).length}`}</button><button onClick={()=>setHistFor("all")} style={{...BTN,minHeight:44,background:"#FFF",color:C.text,border:`1px solid ${C.border}`}}>🕘 변경 기록</button>{!pArch&&<button onClick={()=>openProductForm(null)} style={{...BTN,minHeight:44}}>+ 제품 추가</button>}</div>
            </div>
            <div style={{display:"flex",gap:8,marginBottom:10,flexWrap:"wrap",alignItems:"center"}}>
              <input value={pSearch} onChange={e=>setPSearch(e.target.value)} placeholder="제품명, 브랜드 검색..." style={{...INP,maxWidth:220,padding:"8px 12px",fontSize:12}}/>
              <select value={pCatFilter} onChange={e=>setPCatFilter(e.target.value)} style={{...INP,maxWidth:150,padding:"8px 12px",fontSize:12}}>
                <option value="all">전체 카테고리</option>
                {Object.entries(categories).map(([id,name])=><option key={id} value={id}>{name}</option>)}
              </select>
              <select value={pSort} onChange={e=>setPSort(e.target.value)} style={{...INP,maxWidth:150,padding:"8px 12px",fontSize:12}}>
                <option value="order">순서 (드래그)</option>
                <option value="name">이름순</option>
                <option value="price">가격 낮은순</option>
                <option value="priceDesc">가격 높은순</option>
                <option value="stock">재고 적은순</option>
                <option value="stockDesc">재고 많은순</option>
              </select>
              <span style={{fontSize:11,color:C.tLight}}>{sorted.length}개 제품</span>
            </div>
            {pArch&&<div style={{fontSize:12,color:C.tLight,marginBottom:12,padding:"8px 12px",background:"#F8F9FA",borderRadius:8,border:`1px dashed ${C.border}`,lineHeight:1.5}}>보관한 제품은 손님 화면에 안 보여요. 언제든 복원할 수 있어요. 주문 이력이 없는 제품만 완전히 삭제할 수 있어요.</div>}
            {!pArch&&pSort==="order"&&<div style={{fontSize:11,color:C.tLight,marginBottom:12,padding:"8px 12px",background:"#F8F9FA",borderRadius:8,border:`1px dashed ${C.border}`}}>
              💡 드래그해서 순서 변경 · 변경 즉시 고객 사이트 반영
            </div>}
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(280px,1fr))",gap:12}}>
              {sorted.map((p,idx)=><div key={p.id}
                draggable={!pArch&&pSort==="order"&&!pSearch&&pCatFilter==="all"&&!noDrag}
                onDragStart={()=>{if(!pArch&&pSort==="order"&&!pSearch&&pCatFilter==="all")setDragIdx(idx);}}
                onDragOver={e=>{e.preventDefault();if(dragOverIdx!==idx)setDragOverIdx(idx);}}
                onDragLeave={()=>{if(dragOverIdx===idx)setDragOverIdx(null);}}
                onDrop={e=>handleDrop(e,idx)}
                onDragEnd={()=>{setDragIdx(null);setDragOverIdx(null);}}
                onTouchStart={e=>{if(!pArch)setDragIdx(idx);}}
                onTouchEnd={()=>{if(dragIdx!==null&&dragOverIdx!==null&&dragIdx!==dragOverIdx){const fakeE={preventDefault:()=>{}};handleDrop(fakeE,dragOverIdx);}else{setDragIdx(null);setDragOverIdx(null);}}}
                style={{
                  background:dragIdx===idx?"#E8F0EB":dragOverIdx===idx&&dragIdx!==null?"#FFF3EB":"#FFF",
                  borderRadius:12,padding:16,
                  border:dragOverIdx===idx&&dragIdx!==null?`2px solid ${C.accent}`:`1px solid ${C.border}`,
                  opacity:dragIdx===idx?0.5:p.active?1:0.5,
                  position:"relative",cursor:"grab",
                  transition:"border-color 0.15s, background 0.15s, opacity 0.15s, transform 0.15s",
                  transform:dragOverIdx===idx&&dragIdx!==null?"scale(1.02)":"scale(1)",
                  userSelect:"none",
                }}>
                {/* Position badge */}
                <div style={{position:"absolute",top:8,left:8,background:C.primary,color:"#FFF",fontSize:10,fontWeight:700,padding:"2px 7px",borderRadius:10,zIndex:1}}>#{idx+1}</div>
                {/* Drop direction indicator */}
                {dragOverIdx===idx&&dragIdx!==null&&dragIdx!==idx&&<div style={{position:"absolute",top:8,right:8,background:C.accent,color:"#FFF",fontSize:10,fontWeight:700,padding:"3px 8px",borderRadius:8,zIndex:2,animation:"si .2s ease"}}>{getDir(dragIdx,idx)}</div>}
                {/* Drag being dragged indicator */}
                {dragIdx===idx&&<div style={{position:"absolute",top:8,right:8,background:C.primary,color:"#FFF",fontSize:10,fontWeight:700,padding:"3px 8px",borderRadius:8,zIndex:2}}>✊ 드래그 중</div>}
                {!p.active&&dragIdx!==idx&&!(dragOverIdx===idx&&dragIdx!==null)&&<div style={{position:"absolute",top:8,right:8,fontSize:10,background:"#EEE",padding:"2px 6px",borderRadius:4,color:"#999"}}>비활성</div>}
                <div style={{display:"flex",gap:12,marginTop:4}}>
                  <div style={{width:60,height:60,borderRadius:8,overflow:"hidden",flexShrink:0,background:"#F0EDE8",display:"flex",alignItems:"center",justifyContent:"center"}}>
                    {p.media?.length>0&&p.media[0].url?<img src={p.media[0].url} alt="" style={{width:"100%",height:"100%",objectFit:"contain"}} loading="lazy" draggable={false}/>:<span style={{fontSize:30}}>{p.image||"📦"}</span>}
                  </div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:13,fontWeight:700,marginBottom:2}}>{p.brand&&<span style={{fontSize:10,color:C.accent,fontWeight:600,marginRight:4}}>{p.brand}</span>}{p.nameKo}</div>
                    <div style={{fontSize:11,color:C.tLight,marginBottom:6}}>{p.nameEn}</div>
                    <div style={{display:"flex",gap:8,alignItems:"center",marginBottom:4}}>
                      {p.sale?<><span style={{fontWeight:800,color:C.danger}}>${(p.salePrice||0).toFixed(2)}</span><span style={{fontSize:11,color:C.tLight,textDecoration:"line-through"}}>${(p.price||0).toFixed(2)}</span></>:<span style={{fontWeight:800,color:C.primary}}>${(p.price||0).toFixed(2)}</span>}
                    </div>
                    <div style={{fontSize:12,color:p.stock===0?C.danger:p.stock<=5?C.warn:C.tLight,fontWeight:p.stock<=5?700:400}}>재고: {p.stock}개{p.stock===0&&" ⚠️ 품절"}</div>
                    <div style={{fontSize:11,color:C.tLight}}>{categories[p.category]||p.category}{p.media?.length>0&&<span style={{marginLeft:6}}>📷 {p.media.length}</span>}{p.tiered?.length>0&&<span style={{marginLeft:6,color:C.primary}}>📦 {p.tiered.length}구간</span>}</div>
                    {p.tags?.length>0&&<div style={{display:"flex",flexWrap:"wrap",gap:3,marginTop:4}}>{p.tags.map((tag,i)=><span key={i} style={{fontSize:9,fontWeight:600,padding:"2px 6px",borderRadius:10,background:tag.color||"#EEE",color:tag.textColor||"#555"}}>{tag.label}</span>)}</div>}
                  </div>
                </div>
                {!pArch&&<ProductQuickEdit p={p} ask={setAsk} save={quickSave} saveMark={saveMarks[`p:${p.id}`]} onStock={handleStockChange} stockMarks={stockMark} onDragLock={setNoDrag}/>}
                <div style={{display:"flex",gap:6,marginTop:10,justifyContent:"flex-end",flexWrap:"wrap"}}>
                  <button onClick={()=>setHistFor(p.id)} style={{...BTNS,minHeight:44,background:"#FFF",color:C.text,border:`1px solid ${C.border}`,marginRight:"auto"}}>🕘 기록</button>
                  {!pArch&&<button onClick={()=>openProductForm(p)} onMouseDown={e=>e.stopPropagation()} style={{...BTNS,minHeight:44,background:"#3498DB"}}>✏️ 수정</button>}
                  {pArch?<>
                    <button onClick={()=>archiveProduct(p,false)} onMouseDown={e=>e.stopPropagation()} style={{...BTNS,minHeight:44,background:C.primary}}>📤 복원</button>
                    {canDeleteProduct(p,orders)?<button onClick={()=>askDeleteProduct(p)} onMouseDown={e=>e.stopPropagation()} style={{...BTNS,minHeight:44,background:C.danger}}>🗑 삭제</button>:<span style={{fontSize:11,color:C.tLight,alignSelf:"center",maxWidth:130,lineHeight:1.3}}>주문 이력이 있어 삭제할 수 없어요</span>}
                  </>:<button onClick={()=>archiveProduct(p,true)} onMouseDown={e=>e.stopPropagation()} style={{...BTNS,minHeight:44,background:"#7F8C8D"}}>🗂 보관</button>}
                </div>
              </div>)}
            </div>
            {showPF&&pfInitial&&<ProductFormModal initialData={pfInitial} initialCategories={categories} editPid={editPid} liveProducts={productsRef} onDone={handleProductDone} onClose={()=>setShowPF(false)}/>}
          </div>;
        })()}

        {loaded&&tab==="categories"&&<div className="novo-legacy"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}><h2 style={{fontFamily:"'DM Serif Display',serif",fontSize:24,margin:0}}>📂 카테고리 관리</h2><button onClick={()=>{setCatForm({id:"",nameKo:"",nameEn:""});setEditCatId(null);setShowCatF(true);}} style={BTN}>+ 카테고리 추가</button></div><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(250px,1fr))",gap:12}}>{Object.entries(categories).map(([id,name])=>{const count=products.filter(p=>p.category===id).length;return<div key={id} style={{background:"#FFF",borderRadius:12,padding:16,border:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><div style={{fontSize:16,fontWeight:700,color:C.primary}}>{name}</div><div style={{fontSize:12,color:C.tLight,marginTop:4}}>ID: {id} · 제품 {count}개</div></div><div style={{display:"flex",gap:6}}><button onClick={()=>{setCatForm({id,nameKo:name,nameEn:id});setEditCatId(id);setShowCatF(true);}} style={{...BTNS,background:"#3498DB"}}>✏️</button><button onClick={()=>handleDeleteCategory(id)} style={{...BTNS,background:C.danger}}>🗑</button></div></div>;})}</div>
        {showCatF&&<div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.5)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}><div style={{background:"#FFF",borderRadius:16,maxWidth:520,width:"100%",padding:24}}><h3 style={{margin:"0 0 20px",fontSize:18,fontWeight:700}}>{editCatId?"카테고리 수정":"새 카테고리 추가"}</h3><div style={{marginBottom:12}}><label style={LBL}>카테고리 ID (영문, 소문자)</label><input value={catForm.id} onChange={e=>setCatForm(p=>({...p,id:e.target.value.toLowerCase().replace(/[^a-z0-9_]/g,"")}))} disabled={!!editCatId} placeholder="예: baby_food" style={{...INP,background:editCatId?"#F5F5F5":"#FFF"}}/></div><div style={{marginBottom:12}}><label style={LBL}>카테고리 이름 (한국어)</label><input value={catForm.nameKo} onChange={e=>setCatForm(p=>({...p,nameKo:e.target.value}))} placeholder="예: 이유식" style={INP}/></div><div style={{marginBottom:12}}><label style={LBL}>Category Name (English)</label><input value={catForm.nameEn||""} onChange={e=>setCatForm(p=>({...p,nameEn:e.target.value}))} placeholder="예: Baby Food" style={INP}/></div><div style={{display:"flex",gap:8,justifyContent:"flex-end",marginTop:16}}><button onClick={()=>setShowCatF(false)} style={{...BTN,background:"transparent",color:C.primary,border:`1px solid ${C.primary}`}}>취소</button><button onClick={handleSaveCategory} style={BTN}>저장</button></div></div></div>}
        </div>}

        {loaded&&tab==="promos"&&<div className="novo-legacy"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}><h2 style={{fontFamily:"'DM Serif Display',serif",fontSize:24,margin:0}}>🎟️ 프로모션 관리</h2><button onClick={()=>{setPrf({code:"",type:"percent",value:0,minOrder:0,active:true});setEditPrCode(null);setShowPrF(true);}} style={BTN}>+ 추가</button></div>{promos.map(p=><div key={p.code||p._docId} style={{background:"#FFF",borderRadius:12,padding:16,marginBottom:10,border:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center",opacity:p.active?1:0.5}}><div><div style={{fontWeight:800,fontSize:16,color:C.primary,letterSpacing:1}}>{p.code}</div><div style={{fontSize:13,color:C.tLight,marginTop:4}}>{p.type==="percent"?`${p.value}% 할인`:`$${p.value} 할인`}{p.minOrder>0&&` · 최소 $${p.minOrder}`}</div></div><div style={{display:"flex",gap:6}}><button onClick={()=>{setPrf({...p});setEditPrCode(p.code);setShowPrF(true);}} style={{...BTNS,background:"#3498DB"}}>✏️</button><button onClick={()=>handleDeletePromo(p.code)} style={{...BTNS,background:C.danger}}>🗑</button></div></div>)}
        {showPrF&&<div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.5)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}><div style={{background:"#FFF",borderRadius:16,maxWidth:520,width:"100%",padding:24}}><h3 style={{margin:"0 0 20px",fontSize:18,fontWeight:700}}>{editPrCode?"프로모션 수정":"새 프로모션"}</h3><div style={{marginBottom:12}}><label style={LBL}>코드</label><input value={prf.code} onChange={e=>setPrf(p=>({...p,code:e.target.value.toUpperCase()}))} style={INP} placeholder="예: SUMMER30"/></div><div style={{marginBottom:12}}><label style={LBL}>타입</label><select value={prf.type} onChange={e=>setPrf(p=>({...p,type:e.target.value}))} style={INP}><option value="percent">% 할인</option><option value="fixed">$ 할인</option></select></div><div style={{marginBottom:12}}><label style={LBL}>할인 값</label><input value={prf.value} onChange={e=>setPrf(p=>({...p,value:Number(e.target.value)}))} type="number" style={INP}/></div><div style={{marginBottom:12}}><label style={LBL}>최소 주문 ($)</label><input value={prf.minOrder} onChange={e=>setPrf(p=>({...p,minOrder:Number(e.target.value)}))} type="number" style={INP}/></div><label style={{display:"flex",alignItems:"center",gap:6,fontSize:13,cursor:"pointer",marginBottom:16}}><input type="checkbox" checked={prf.active} onChange={e=>setPrf(p=>({...p,active:e.target.checked}))}/>활성화</label><div style={{display:"flex",gap:8,justifyContent:"flex-end"}}><button onClick={()=>setShowPrF(false)} style={{...BTN,background:"transparent",color:C.primary,border:`1px solid ${C.primary}`}}>취소</button><button onClick={handleSavePromo} style={BTN}>저장</button></div></div></div>}
        </div>}

        {loaded&&tab==="inventory"&&<StockView products={liveProducts} onChange={handleStockChange} marks={stockMark} heldMap={heldMap} low={lowOnly} setLow={setLowOnly}/>}
        {loaded&&tab==="more"&&<MoreView go={setTab} onLogout={onLogout} onTestMail={adminTestMail} orders={orders} now={now}/>}
      </div>
      {!wide&&<nav aria-label="메인 메뉴" style={{position:"fixed",left:0,right:0,bottom:0,zIndex:1000,display:"grid",gridTemplateColumns:"repeat(5,1fr)",background:"#FFF",borderTop:`1px solid ${C.border}`,paddingBottom:"env(safe-area-inset-bottom)"}}>{PHONE_TABS.map(t=>{const on=tab===t.k||(t.k==="more"&&(tab==="categories"||tab==="promos"));return <button key={t.k} onClick={()=>{if(t.k==="orders"&&tab!=="orders")setOSub("list");setTab(t.k);}} aria-current={on?"page":undefined} style={{position:"relative",background:"none",border:"none",minHeight:56,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:2,fontSize:11,fontWeight:600,color:on?C.primary:C.tLight,cursor:"pointer",fontFamily:"'DM Sans',sans-serif"}}>{on&&<span style={{position:"absolute",top:0,left:"22%",right:"22%",height:3,background:C.primary,borderRadius:"0 0 3px 3px"}}/>}<span style={{fontSize:20,lineHeight:1}}>{t.i}</span>{t.l}{t.k==="today"&&submittedCount>0&&<span style={{position:"absolute",top:5,left:"calc(50% + 6px)",minWidth:18,height:18,borderRadius:9,background:C.danger,color:"#FFF",fontSize:11,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center",padding:"0 5px"}}>{submittedCount}</span>}</button>;})}</nav>}
      {refundFor&&orders.some(o=>o._docId===refundFor.id)&&<RefundSheet key={refundFor.id} order={orders.find(o=>o._docId===refundFor.id)} init={refundFor} wide={wide} onClose={()=>setRefundFor(null)} onDone={m=>{setRefundFor(null);noti(m);}}/>}
      {ask&&<ConfirmSheet ask={ask} onClose={()=>setAsk(null)} wide={wide}/>}
      {msg&&<MessageSheet order={orders.find(x=>x._docId===msg.o._docId)||msg.o} kind={msg.kind} now={now} wide={wide} onClose={()=>setMsg(null)} send={args=>adminSendNotice(msg.o._docId,args)}/>}
      {undo&&<div role="status" style={{position:"fixed",left:"50%",transform:"translateX(-50%)",bottom:wide?24:76,maxWidth:"min(420px,calc(100vw - 24px))",width:"max-content",background:"#2C3E50",color:"#FFF",padding:"6px 8px 6px 16px",borderRadius:12,fontSize:13,fontWeight:600,zIndex:2000,boxShadow:"0 4px 20px rgba(0,0,0,.25)",display:"flex",alignItems:"center",gap:10}}><span>{undo.text}</span><button onClick={()=>{const f=undo.fn;setUndo(null);f();}} style={{minHeight:44,padding:"0 14px",background:"none",border:"1px solid rgba(255,255,255,.5)",borderRadius:8,color:"#FFF",fontWeight:700,fontFamily:"inherit",cursor:"pointer",whiteSpace:"nowrap",flexShrink:0}}>되돌리기</button></div>}
    </div>
  );
}
