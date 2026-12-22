import React, { useState, useEffect, useRef } from "react";
import { C, INP, BTN44, GHOST44 } from "./theme";
import { Pill, LatePill, Segmented, useWide } from "./ui";
import { noteOf, NOTE_MAX, noticesOf, lastNotice, noticeAllowed, noticeLine, canArchive, canDeleteOrder, hasAnyNotice, TABS, inTab, methodOk, matchOrder, byNewest, nextStep, addressLine, itemLabel, packTotals, parseTrackingPaste, isShip, isCookingStatus, isPayLate, isShipLate, iPaidAtMs, money, methodOf, fmtOrderAt, paymentText, handWord, outsideIrvine } from "./adminLogic";
import { toMs, ageText, errKo, payDueMs } from "../adminOrders";
import { AutoMailPill, AutoMailRows, MailOption } from "./AutoMail";
import { MethodPicker, METHOD_ICON } from "./MethodPicker";
import { RefundSection } from "./Refunds";
import { OrderPdfRows } from "./OrderPdf";
import { refundableLeft } from "../refunds";
import { fulfillMethodOf, originalMethod } from "../fulfill";

const card = { background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14 };
const lbl = { fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 6, letterSpacing: ".03em" };
const methodIcon = o => METHOD_ICON[fulfillMethodOf(o)];
const OutsidePill = () => <Pill bg="#FFF1E0" fg="#A15400">얼바인 밖 주소</Pill>;
const trackUrl = t => { const s = t.trim(); return s.toUpperCase().startsWith("1Z") ? `https://www.ups.com/track?tracknum=${s}` : s.length >= 20 ? `https://tools.usps.com/go/TrackConfirmAction?tLabels=${s}` : `https://www.fedex.com/fedextrack/?trknbr=${s}`; };
const REVERT_TO = { payment_submitted: "미입금", preparing: "결제 확인" }; // the only steps back the server allows

const KV = ({ icon, children }) => <div style={{ display: "flex", gap: 8, fontSize: 14, padding: "3px 0", alignItems: "flex-start" }}><span style={{ width: 20, flex: "none" }}>{icon}</span><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{children}</span></div>;

// Admin memo for one order (the customer never sees it). Saves by itself 0.8 s after typing stops, or when the box loses focus.
function NoteBox({ o, a }) {
  const [val, setVal] = useState(noteOf(o));
  const [mark, setMark] = useState(null); // saving | saved | err
  const [errText, setErrText] = useState("");
  const timer = useRef(null), saved = useRef(noteOf(o)), cur = useRef(noteOf(o)), alive = useRef(true), orderRef = useRef(o);
  orderRef.current = o;
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (timer.current) { clearTimeout(timer.current); if (cur.current !== saved.current) a.saveNote(orderRef.current, cur.current).catch(() => {}); } }; }, []); // eslint-disable-line
  const save = async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const v = cur.current;
    if (v === saved.current && mark !== "err") return;
    setMark("saving");
    try { await a.saveNote(orderRef.current, v); saved.current = v; if (alive.current) setMark(cur.current === v ? "saved" : null); }
    catch (e) { if (alive.current) { setMark("err"); setErrText(errKo(e)); } }
  };
  const change = v => { const t = v.slice(0, NOTE_MAX); setVal(t); cur.current = t; setMark(null); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(save, 800); };
  return <div>
    <div style={lbl}>관리자 메모 (손님에게 안 보여요)</div>
    <textarea value={val} onChange={e => change(e.target.value)} onBlur={save} maxLength={NOTE_MAX} placeholder="예: 선물 포장 요청, 전화로 입금 확인함" aria-label="관리자 메모" style={{ ...INP, minHeight: 72, fontSize: 16, lineHeight: 1.5, resize: "vertical" }} />
    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, fontWeight: 600, minHeight: 18, marginTop: 3 }}>
      <span aria-live="polite" style={{ color: mark === "err" ? C.danger : "#1E7D46" }}>{mark === "saving" ? <span style={{ color: C.tLight }}>저장 중…</span> : mark === "saved" ? "저장됨 ✓" : mark === "err" ? <>저장하지 못했어요. {errText} <button onClick={save} style={{ border: "none", background: "none", color: C.danger, textDecoration: "underline", fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: 12, padding: 0, minHeight: 32 }}>다시 저장</button></> : ""}</span>
      <span style={{ color: C.tLight, fontWeight: 500 }}>{val.length}/{NOTE_MAX}</span>
    </div>
  </div>;
}

// "Payment not found": asked first, with the box for mailing the customer (on by default).
const askNotFound = (o, a) => {
  const opt = { sendMail: true };
  a.ask({ title: "입금을 못 찾았나요?", body: `${o.orderNum}: 결제 대기로 돌리고 입금 기한을 24시간 새로 시작합니다.`, big: <MailOption order={o} opt={opt} />, ok: "네, 못 찾았어요", color: "#B7791F", onOk: () => a.act(o, "notFound", `${o.orderNum} → 입금 못 찾음 (결제 대기)`, { sendMail: opt.sendMail }) });
};

// a = actions from the dashboard: act, ask, copyLink, reissue, trackingChange, trkMark, openMsg, renderEvents
function OrderDetail({ o, now, a, moreOpen, setMoreOpen, logOpen, setLogOpen }) {
  const nx = nextStep(o);
  const late = isPayLate(o, now), sLate = isShipLate(o, now);
  const paidAt = iPaidAtMs(o);
  const mark = a.trkMark[o._docId];
  const cooking = isCookingStatus(o);
  return <div style={{ borderTop: `1px solid ${C.border}`, padding: 12, display: "grid", gap: 12 }}>
    {nx && nx.k === "ship" && <div>
      <div style={lbl}>송장 번호</div>
      <input value={o.trackingNum || ""} onChange={e => a.trackingChange(o, e.target.value)} placeholder="송장 번호를 입력하세요" inputMode="text" style={{ ...INP, minHeight: 48, fontSize: 16 }} />
      <div aria-live="polite" style={{ fontSize: 12, fontWeight: 600, minHeight: 18, marginTop: 3, color: mark === "err" ? C.danger : "#1E7D46" }}>{mark === "saving" ? <span style={{ color: C.tLight }}>저장 중…</span> : mark === "saved" ? "저장됨 ✓" : mark === "err" ? "저장하지 못했어요" : ""}</div>
      <button disabled={!(o.trackingNum || "").trim() || mark === "saving"} onClick={() => a.act(o, "ship", `${o.orderNum} → 발송`, { trackingNum: o.trackingNum.trim() })} style={{ ...BTN44, width: "100%", background: "#7A4BB0", opacity: (o.trackingNum || "").trim() ? 1 : 0.45 }}>🚚 발송 처리</button>
    </div>}
    {nx && nx.k === "pay" && <div style={{ display: "grid", gap: 8 }}>
      <button onClick={() => a.approve(o)} style={{ ...BTN44, width: "100%", background: "#B26A00" }}>✓ 결제 승인</button>
      <button onClick={() => askNotFound(o, a)} style={{ ...GHOST44, width: "100%" }}>❓ 입금을 못 찾았어요</button>
    </div>}
    {nx && !["ship", "pay"].includes(nx.k) && <button onClick={() => a.next(o, nx)} style={{ ...BTN44, width: "100%", background: nx.k === "prep" ? "#1F6FB2" : "#2C3E50" }}>{nx.label}</button>}
    {cooking && !isShip(o) && o.status === "confirmed" && <button onClick={() => a.act(o, "deliver", `${o.orderNum} → ${handWord(o)} 완료`)} style={{ ...GHOST44, width: "100%" }}>{handWord(o) === "픽업" ? "📍" : methodIcon(o)} 바로 {handWord(o)} 완료</button>}
    {o.status === "pending_payment" && <div style={{ ...card, background: "#EEF0F3", border: "none", color: C.tLight, padding: 12, fontSize: 14 }}>손님이 아직 “I Paid”를 누르지 않았어요. ({toMs(o.createdAt) ? `${ageText(toMs(o.createdAt), now)} 전 주문` : "주문 시각 모름"})</div>}
    {(late || sLate) && <div style={{ ...card, background: C.dLight, borderColor: "#F3B8B2", padding: 12 }}>
      <div style={{ ...lbl, color: C.danger }}>{late ? `입금 기한 지남 · 기한 ${fmtOrderAt(payDueMs(o), now)}` : `발송 지연 · 입금 확인 후 ${ageText(toMs(o.updatedAt), now)}`}</div>
      <button onClick={() => a.openMsg(o, late ? "pay" : "ship")} style={{ ...BTN44, width: "100%", background: C.danger }}>{late ? "💬 입금 안내 보내기" : "💬 발송 안내 보내기"}</button>
    </div>}
    {["pay", "ship"].some(k => noticesOf(o, k).length > 0) && <div>
      <div style={lbl}>손님 안내 기록</div>
      <div style={{ background: "#F8F9FA", borderRadius: 10, padding: "6px 12px", fontSize: 13, display: "grid", gap: 4 }}>
        {["pay", "ship"].flatMap(k => noticesOf(o, k)).sort((x, y) => (toMs(x.at) || 0) - (toMs(y.at) || 0)).map((n, i) => <div key={i}>✉️ {noticeLine(n, now)}</div>)}
      </div>
    </div>}
    <MethodPicker o={o} a={a} />
    <AutoMailRows o={o} now={now} />
    <OrderPdfRows key={`pdf-${o._docId}`} o={o} now={now} />
    <RefundSection o={o} now={now} a={a} />
    <div>
      <div style={lbl}>연락처 · 배송</div>
      {fmtOrderAt(o.createdAt, now) && <KV icon="🕒">주문 {fmtOrderAt(o.createdAt, now)}</KV>}
      <KV icon="📞">{o.phone || "-"}</KV>
      <KV icon="✉️">{o.email || <span style={{ color: C.tLight }}>이메일 없음</span>}</KV>
      {o.igHandle && <KV icon="📷">@{o.igHandle}</KV>}
      <KV icon={isShip(o) ? "📍" : methodIcon(o)}>{addressLine(o) || <span style={{ color: C.tLight }}>{fulfillMethodOf(o) === "irvine" ? "얼바인 배달 (주소 없음)" : "주소 없음"}</span>}{o.customer && o.customer.gateCode ? ` · Gate: ${o.customer.gateCode}` : ""}{outsideIrvine(o) && <> <OutsidePill /></>}</KV>
      {o.trackingNum && <KV icon="🚚"><a href={trackUrl(o.trackingNum)} target="_blank" rel="noopener noreferrer" style={{ color: "#7A4BB0", fontWeight: 600, display: "inline-flex", alignItems: "center", minHeight: 44, margin: "-10px 0" }}>{o.trackingNum} →</a></KV>}
      {paymentText(o) && <KV icon="💳">{paymentText(o)}{paidAt ? ` · I Paid ${ageText(paidAt, now)} 전` : ""}</KV>}
    </div>
    <div>
      <div style={lbl}>상품</div>
      <div style={{ background: "#F8F9FA", borderRadius: 10, padding: "6px 12px", fontSize: 14 }}>
        {(o.items || []).map((it, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "5px 0", borderBottom: `1px solid ${C.border}` }}><span style={{ overflowWrap: "anywhere" }}>{itemLabel(it)} × {it.qty}</span><span>{money(it.price * it.qty)}</span></div>)}
        {(o.discount || 0) > 0 && <div style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", color: C.danger }}><span>할인</span><span>-{money(o.discount)}</span></div>}
        <div style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", color: C.tLight }}><span>배송비</span><span>{originalMethod(o) !== "delivery" ? "없음" : o.shipping === 0 ? "무료" : money(o.shipping)}</span></div>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0 3px", fontWeight: 700 }}><span>합계</span><span>{money(o.total)}</span></div>
      </div>
    </div>
    <NoteBox key={o._docId} o={o} a={a} />
    <button onClick={() => setMoreOpen(!moreOpen)} aria-expanded={moreOpen} style={{ ...GHOST44, width: "100%" }}>{moreOpen ? "더보기 닫기 ▴" : "더보기 ▾"}</button>
    {moreOpen && <div style={{ background: C.bg, borderRadius: 12, padding: 6, display: "grid", gap: 4 }}>
      {o.status === "pending_payment" && <MenuBtn onClick={() => a.approve(o, true)}>💳 입금을 직접 확인했어요 (결제 확인)</MenuBtn>}
      {REVERT_TO[o.status] && <MenuBtn onClick={() => a.ask({ title: "이전 단계로 되돌릴까요?", body: `${o.orderNum}: ${Pill_label(o.status)} → ${REVERT_TO[o.status]}`, ok: "되돌리기", color: "#B7791F", onOk: () => a.act(o, "revert", `${o.orderNum} ← ${REVERT_TO[o.status]}`) })}>↩️ 이전 단계로 되돌리기 ({REVERT_TO[o.status]})</MenuBtn>}
      {["pending_payment", "payment_submitted", "confirmed", "preparing"].includes(o.status) && <MenuBtn danger onClick={() => a.askCancel(o)}>🚫 주문 취소</MenuBtn>}
      {o.status === "cancelled" && <MenuBtn onClick={() => a.ask({ title: "주문을 되살릴까요?", body: `${o.orderNum}: 재고를 다시 잡고 '결제 확인' 상태로 돌립니다. 재고가 모자라면 되살려지지 않습니다.`, ok: "되살리기", color: C.primary, onOk: () => a.act(o, "revive", `${o.orderNum} → 주문 되살림 (결제 확인)`) })}>♻️ 주문 되살리기</MenuBtn>}
      {["pay", "ship"].filter(k => noticeAllowed(o, k)).map(k => <MenuBtn key={k} onClick={() => a.openMsg(o, k)}>💬 {k === "pay" ? "입금 안내 보내기" : "발송 안내 보내기"}{lastNotice(o, k) ? " (이미 보냄)" : ""}</MenuBtn>)}
      {o.token && <MenuBtn onClick={() => a.copyLink(o)}>🔗 주문 링크 복사</MenuBtn>}
      {o.token && <MenuBtn onClick={() => a.reissue(o)}>🔄 링크 새로 만들기</MenuBtn>}
      {canArchive(o) && <MenuBtn onClick={() => a.archive(o, true)}>🗂 보관 (목록에서 숨김)</MenuBtn>}
      {o.archived && <MenuBtn onClick={() => a.archive(o, false)}>📤 보관함에서 꺼내기</MenuBtn>}
      {canDeleteOrder(o) && <MenuBtn danger onClick={() => a.askDelete(o)}>🗑 완전 삭제 (돈 받지 않은 주문만)</MenuBtn>}
      {!canDeleteOrder(o) && o.status !== "pending_payment" && <div style={{ fontSize: 12, color: C.tLight, padding: "2px 8px" }}>💡 결제된 주문은 삭제할 수 없어요. 보관만 가능해요.</div>}
      <MenuBtn onClick={() => setLogOpen(!logOpen)}>🕘 {logOpen ? "기록 닫기" : "기록 보기"}</MenuBtn>
      {o.token && <div style={{ fontSize: 11, color: C.tLight, padding: "2px 8px" }}>링크는 주문에 적힌 연락처로만 보내세요.</div>}
    </div>}
    {moreOpen && logOpen && <div style={{ padding: "8px 12px", background: "#F8F9FA", borderRadius: 8 }}>{a.renderEvents(o)}</div>}
  </div>;
}
const Pill_label = s => ({ payment_submitted: "입금 확인중", preparing: "준비중" }[s] || s);
const MenuBtn = ({ children, onClick, danger }) => <button onClick={onClick} style={{ minHeight: 44, background: "#FFF", border: "none", borderRadius: 8, textAlign: "left", padding: "0 12px", fontWeight: 600, fontSize: 14, cursor: "pointer", fontFamily: "inherit", color: danger ? C.danger : C.text }}>{children}</button>;

function OrderCard({ o, now, a, open, onToggle, selMode, picked, onPick }) {
  const nx = nextStep(o);
  const [moreOpen, setMoreOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const late = isPayLate(o, now), sLate = isShipLate(o, now);
  const canPick = selMode && isCookingStatus(o);
  const stop = fn => e => { e.stopPropagation(); fn(); };
  return <div id={`o-${o._docId}`} style={{ ...card, marginBottom: 8, overflow: "hidden", borderColor: open ? C.primary : C.border, boxShadow: open ? "0 2px 10px rgba(45,90,61,.12)" : "none" }}>
    <div role="button" tabIndex={0} aria-expanded={open} onClick={canPick ? () => onPick(o._docId) : onToggle} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); (canPick ? () => onPick(o._docId) : onToggle)(); } }}
      style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", minHeight: 68, cursor: "pointer" }}>
      {canPick && <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 8, border: `2px solid ${picked ? C.primary : "#C5CBD6"}`, background: picked ? C.primary : "#FFF", color: "#FFF", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, flex: "none" }}>{picked ? "✓" : ""}</span>}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{(o.customer && o.customer.name) || "(이름 없음)"}</div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginTop: 3, fontSize: 12, color: C.tLight }}>
          <span>{o.orderNum}</span><span>{methodIcon(o)}</span><Pill status={o.status} />{outsideIrvine(o) && <OutsidePill />}{late && <LatePill>입금 기한 지남</LatePill>}{sLate && <LatePill>발송 지연</LatePill>}{hasAnyNotice(o) && <Pill bg="#E8F0EB" fg="#1E7D46">✉️ 안내 보냄</Pill>}{o.archived && <Pill bg="#EEF0F3" fg="#6B7587">보관</Pill>}
          <AutoMailPill o={o} now={now} />
          {o.paymentStatus === "refund_needed" && refundableLeft(o) > 0 && <LatePill>환불 필요</LatePill>}
        </div>
        {fmtOrderAt(o.createdAt, now) && <div style={{ marginTop: 2, fontSize: 12, color: C.tLight }}>{fmtOrderAt(o.createdAt, now)}</div>}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
        <div style={{ fontWeight: 800, fontSize: 16 }}>{money(o.total)}</div>
        {!open && !selMode && nx && <button onClick={stop(() => (nx.k === "ship" ? onToggle() : a.next(o, nx)))} style={{ ...BTN44, padding: "0 14px", fontSize: 13, background: nx.k === "pay" ? "#B26A00" : "#FFF", color: nx.k === "pay" ? "#FFF" : C.primary, border: nx.k === "pay" ? "none" : `1px solid ${C.primary}` }}>{nx.label}</button>}
        {!open && !selMode && !nx && late && <button onClick={stop(() => a.openMsg(o, "pay"))} style={{ ...GHOST44, padding: "0 14px", fontSize: 13 }}>입금 안내</button>}
      </div>
    </div>
    {open && <OrderDetail o={o} now={now} a={a} moreOpen={moreOpen} setMoreOpen={setMoreOpen} logOpen={logOpen} setLogOpen={setLogOpen} />}
  </div>;
}

// props: orders, now, tab/setTab, meth/setMeth, q/setQ, openId/setOpenId, a (actions), onPack(), onBulk(ids), children (old panels above the list)
export function OrdersList({ orders, now, tab, setTab, meth, setMeth, q, setQ, openId, setOpenId, a, onPack, onBulk, onPrep, inPanel }) {
  const [selMode, setSelMode] = useState(false);
  const barBottom = useWide() ? 8 : "calc(64px + env(safe-area-inset-bottom))"; // above the phone's bottom tab bar
  const [picked, setPicked] = useState({});
  const query = q.trim();
  const counts = Object.fromEntries(TABS.map(t => [t.k, orders.filter(o => inTab(o, t.k, now) && methodOk(o, meth)).length]));
  const found = (query ? orders.filter(o => methodOk(o, meth) && matchOrder(o, query)) : orders.filter(o => inTab(o, tab, now) && methodOk(o, meth))).sort(byNewest);
  // While the clean-up panel above lists an order, the same order is not repeated below it (search still finds it).
  const rows = !query && inPanel ? found.filter(o => !inPanel.has(o._docId)) : found;
  const moved = found.length - rows.length;
  useEffect(() => { setSelMode(false); setPicked({}); }, [tab]);
  useEffect(() => { if (openId) { const el = document.getElementById(`o-${openId}`); if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" }); } }, [openId, tab]);
  const pickedRows = rows.filter(o => picked[o._docId] && isCookingStatus(o));
  const pickedIds = pickedRows.map(o => o._docId);
  const prepN = pickedRows.filter(o => o.status === "confirmed").length;
  const shipIds = pickedRows.filter(isShip).map(o => o._docId);
  const clearSel = () => { setSelMode(false); setPicked({}); };
  return <div>
    <div style={{ ...card, display: "flex", alignItems: "center", gap: 8, padding: "0 12px", minHeight: 48, borderRadius: 12 }}>
      <span aria-hidden="true">🔎</span>
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="주문번호·이름·전화·보낸 사람·이메일·송장" aria-label="주문 검색" autoComplete="off" style={{ flex: 1, border: "none", outline: "none", font: "inherit", fontSize: 16, minHeight: 44, background: "none", minWidth: 0 }} />
    </div>
    <div style={{ fontSize: 12, color: C.tLight, margin: "6px 4px 10px" }}>보낸 사람 이름(Venmo/Zelle), 이메일, 송장 번호로도 찾아요.</div>
    <div role="tablist" aria-label="주문 상태" style={{ display: "flex", gap: 8, overflowX: "auto", padding: "2px 0 10px", scrollbarWidth: "none" }}>
      {TABS.map(t => { const on = tab === t.k && !query; return <button key={t.k} role="tab" aria-selected={on} onClick={() => { setQ(""); setTab(t.k); setOpenId(null); }} style={{ flex: "none", minHeight: 44, padding: "0 14px", borderRadius: 22, background: on ? C.primary : "#FFF", border: `1px solid ${on ? C.primary : C.border}`, fontSize: 13, fontWeight: 600, color: on ? "#FFF" : C.tLight, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>{t.l} <span style={{ fontSize: 12, fontWeight: t.warn && counts[t.k] ? 700 : 500, color: on ? "#FFF" : t.warn && counts[t.k] ? C.danger : "inherit" }}>{counts[t.k]}</span></button>; })}
    </div>
    <div style={{ marginBottom: 12 }}><Segmented label="받는 방법 거르기" items={[["all", "전체"], ["ship", "📦 택배"], ["pickup", "🏪 픽업·배달"]]} value={meth} onChange={setMeth} /></div>
    {!query && tab === "arch" && <div style={{ fontSize: 12, color: C.tLight, margin: "0 4px 10px" }}>보관한 주문은 다른 탭에 안 보여요. 검색에는 나와요.</div>}
    {query && <div style={{ fontSize: 12, color: C.tLight, margin: "0 4px 10px" }}>모든 탭에서 “{query}” 검색 · {rows.length}건</div>}
    {!query && (tab === "ship" || tab === "pickup") && <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
      {tab === "ship" && <button onClick={onPack} style={{ ...GHOST44, flex: 1 }}>🧾 포장 목록</button>}
      <button onClick={() => { setSelMode(!selMode); setPicked({}); }} style={{ ...GHOST44, flex: 1 }}>{selMode ? "선택 끝내기" : "☑️ 여러 건 선택"}</button>
    </div>}
    {moved > 0 && <div role="status" style={{ fontSize: 13, color: C.tLight, margin: "0 4px 10px", lineHeight: 1.5 }}>위 정리 목록에 있는 {moved}건은 여기서 뺐어요. 정리 목록을 닫으면 다시 보여요.</div>}
    {!found.length && <div style={{ textAlign: "center", color: C.tLight, padding: "30px 0", fontSize: 14, lineHeight: 1.7 }}>{query ? "찾는 주문이 없어요." : tab === "arch" ? "보관한 주문이 없어요. 끝난 주문은 ‘더보기 → 보관’으로 여기에 모아 둘 수 있어요." : <>이 탭에는 주문이 없어요.<br />할 일을 다 끝냈어요 👏</>}</div>}
    {rows.map(o => <OrderCard key={o._docId || o.orderNum} o={o} now={now} a={a} open={openId === o._docId} onToggle={() => setOpenId(openId === o._docId ? null : o._docId)} selMode={selMode} picked={!!picked[o._docId]} onPick={id => setPicked(p => ({ ...p, [id]: !p[id] }))} />)}
    {selMode && <div style={{ position: "sticky", bottom: barBottom, background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14, padding: 10, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", boxShadow: "0 -4px 16px rgba(0,0,0,.08)", marginTop: 10 }}>
      <b style={{ flex: 1, minWidth: 70 }}>{pickedIds.length}건 선택</b>
      <button disabled={!prepN} onClick={() => onPrep(pickedIds, clearSel)} style={{ ...GHOST44, color: C.primary, borderColor: C.primary, opacity: prepN ? 1 : 0.45 }}>준비 시작{prepN ? ` ${prepN}` : ""}</button>
      {(tab === "ship" || shipIds.length > 0) && <button disabled={!shipIds.length} onClick={() => onBulk(shipIds)} style={{ ...BTN44, opacity: shipIds.length ? 1 : 0.45 }}>한 번에 발송</button>}
    </div>}
    {selMode && <div style={{ fontSize: 12, color: C.tLight, margin: "6px 4px" }}>결제 승인은 일괄로 할 수 없어요. 한 건씩 확인해 주세요.</div>}
  </div>;
}

export function PackView({ orders, now, packed, setPacked, onBack, onBulk }) {
  const os = orders.filter(o => isShip(o) && isCookingStatus(o)).sort((x, y) => (toMs(x.createdAt) || 0) - (toMs(y.createdAt) || 0));
  const totals = packTotals(os);
  const done = os.filter(o => packed[o._docId]);
  const target = done.length ? done : os;
  return <div>
    <button onClick={onBack} style={{ ...GHOST44, marginBottom: 12 }}>← 주문으로</button>
    <div style={{ ...card, padding: 14 }}>
      <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>상품별 합계 · 택배 {os.length}건</h3>
      {!totals.length && <div style={{ color: C.tLight, padding: 8 }}>포장할 주문이 없어요.</div>}
      {totals.map((t, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "8px 0", borderTop: i ? `1px solid ${C.border}` : "none", fontSize: 15 }}><span style={{ overflowWrap: "anywhere" }}>{t.label}</span><b>×{t.qty}</b></div>)}
    </div>
    <div style={{ fontSize: 12, fontWeight: 700, color: C.tLight, margin: "18px 2px 8px" }}>주문별 체크 ({done.length}/{os.length} 포장 완료 · 이 체크는 화면을 닫으면 사라져요)</div>
    <div style={{ ...card, padding: "4px 14px" }}>
      {os.map(o => { const on = !!packed[o._docId]; return <button key={o._docId} onClick={() => setPacked(p => ({ ...p, [o._docId]: !p[o._docId] }))} aria-pressed={on} style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", minHeight: 60, background: "none", border: "none", borderBottom: `1px solid ${C.border}`, textAlign: "left", padding: "8px 0", cursor: "pointer", fontFamily: "inherit", opacity: on ? 0.55 : 1 }}>
        <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 8, border: `2px solid ${on ? C.primary : "#C5CBD6"}`, background: on ? C.primary : "#FFF", color: "#FFF", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, flex: "none" }}>{on ? "✓" : ""}</span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}><b>{(o.customer && o.customer.name) || ""}</b> <span style={{ color: C.tLight, fontSize: 12 }}>{o.orderNum}{isShipLate(o, now) ? " · ⏰ 지연" : ""}{fmtOrderAt(o.createdAt, now) ? ` · ${fmtOrderAt(o.createdAt, now)}` : ""}</span><br /><span style={{ color: C.tLight, fontSize: 13 }}>{(o.items || []).map(itemLabel).map((s, i) => `${s} ×${o.items[i].qty}`).join(", ")}</span></span>
      </button>; })}
      {!os.length && <div style={{ color: C.tLight, padding: 16, textAlign: "center" }}>포장할 주문이 없어요.</div>}
    </div>
    <button disabled={!target.length} onClick={() => onBulk(target.map(o => o._docId))} style={{ ...BTN44, width: "100%", marginTop: 12, opacity: target.length ? 1 : 0.45 }}>🚚 {done.length ? `포장 끝난 ${done.length}건` : `전체 ${os.length}건`} 한 번에 발송</button>
  </div>;
}

// Several parcels at once: one tracking number per order (typed or pasted as "order number,tracking number"), one confirmation, then the usual ship action for each order, one after another.
export function BulkShipView({ orders, ids, onBack, run, ask }) {
  const barBottom = useWide() ? 8 : "calc(64px + env(safe-area-inset-bottom))";
  const os = ids.map(id => orders.find(o => o._docId === id)).filter(o => o && isShip(o) && isCookingStatus(o));
  const [trk, setTrk] = useState(() => Object.fromEntries(os.map(o => [o._docId, (o.trackingNum || "").trim()])));
  const [csv, setCsv] = useState("");
  const [csvMsg, setCsvMsg] = useState("");
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const ready = os.filter(o => (trk[o._docId] || "").trim());
  const apply = () => {
    const { rows, bad } = parseTrackingPaste(csv);
    const next = { ...trk }; const none = []; let n = 0;
    for (const r of rows) { const o = os.find(x => (x.orderNum || "").toLowerCase() === r.orderNum.toLowerCase()); if (o) { next[o._docId] = r.trackingNum; n++; } else none.push(r.orderNum); }
    setTrk(next);
    setCsvMsg(`${n}건 채웠어요.${none.length ? ` 이 화면에 없는 주문번호: ${none.join(", ")}.` : ""}${bad.length ? ` 읽지 못한 줄 ${bad.length}개.` : ""}`);
  };
  const go = () => ask({
    title: `${ready.length}건을 발송 처리할까요?`,
    body: `${os.length - ready.length > 0 ? `송장이 없는 ${os.length - ready.length}건은 이번에 보내지 않아요. ` : ""}한 건씩 차례로 처리해요. 잘못 보내도 이전 단계로 되돌릴 수는 있어요.`,
    ok: "네, 발송", color: "#7A4BB0",
    onOk: async () => { setBusy(true); try { setRes(await run(ready.map(o => ({ o, trackingNum: trk[o._docId].trim() })))); } finally { setBusy(false); } },
  });
  if (res) return <div>
    <div role={res.fail.length ? "alert" : "status"} style={{ ...card, padding: 16, borderLeft: `4px solid ${res.fail.length ? C.danger : C.success}` }}>
      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>한 번에 발송 결과</div>
      <div style={{ fontSize: 14 }}>✓ 발송 처리 {res.ok.length}건{res.fail.length > 0 && ` · ⚠ 실패 ${res.fail.length}건`}</div>
      {res.ok.length > 0 && <div style={{ fontSize: 12, color: C.tLight, marginTop: 4, overflowWrap: "anywhere" }}>{res.ok.join(", ")}</div>}
      {res.fail.length > 0 && <div style={{ background: C.dLight, borderRadius: 8, padding: "8px 12px", marginTop: 10, fontSize: 13, lineHeight: 1.7 }}>{res.fail.map((f, i) => <div key={i}><b>{f.orderNum}</b> — {f.why}</div>)}<div style={{ color: C.tLight, marginTop: 4 }}>실패한 주문은 바뀌지 않았어요.</div></div>}
    </div>
    <button onClick={onBack} style={{ ...BTN44, width: "100%", marginTop: 12 }}>주문으로 돌아가기</button>
  </div>;
  return <div>
    <button onClick={onBack} style={{ ...GHOST44, marginBottom: 12 }}>← 돌아가기</button>
    <div style={{ ...card, padding: 14 }}>
      <b>주문마다 송장번호를 넣어 주세요</b>
      <div style={{ fontSize: 12, color: C.tLight, margin: "4px 0 10px" }}>송장이 없는 주문은 이번에 발송하지 않고 남겨 둬요. 확인은 마지막에 한 번만 받아요.</div>
      <div style={lbl}>CSV로 붙여넣기 (주문번호,송장번호)</div>
      <textarea value={csv} onChange={e => setCsv(e.target.value)} placeholder="N-1045,9400 1118 9922 3300 0001 11" style={{ ...INP, minHeight: 70 }} />
      <button onClick={apply} disabled={!csv.trim()} style={{ ...GHOST44, width: "100%", marginTop: 8, opacity: csv.trim() ? 1 : 0.5 }}>CSV 적용</button>
      <div aria-live="polite" style={{ fontSize: 12, color: "#1E7D46", fontWeight: 600, marginTop: 4, minHeight: 16 }}>{csvMsg}</div>
    </div>
    <div style={{ fontSize: 12, fontWeight: 700, color: C.tLight, margin: "18px 2px 8px" }}>발송할 주문 {os.length}건</div>
    {os.map(o => <div key={o._docId} style={{ ...card, padding: 14, marginBottom: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b>{(o.customer && o.customer.name) || ""}</b><span style={{ color: C.tLight, fontSize: 12 }}>{o.orderNum}{fmtOrderAt(o.createdAt) ? ` · ${fmtOrderAt(o.createdAt)}` : ""}</span></div>
      <div style={{ fontSize: 12, color: C.tLight, margin: "3px 0 8px" }}>{(o.items || []).map(it => `${itemLabel(it)} ×${it.qty}`).join(", ")}</div>
      <input value={trk[o._docId] || ""} onChange={e => setTrk(t => ({ ...t, [o._docId]: e.target.value }))} placeholder="송장번호" aria-label={`${o.orderNum} 송장번호`} style={{ ...INP, minHeight: 48, fontSize: 16 }} />
    </div>)}
    {!os.length && <div style={{ textAlign: "center", color: C.tLight, padding: 30 }}>발송할 택배 주문이 없어요.</div>}
    <div style={{ position: "sticky", bottom: barBottom, background: "#FFF", border: `1px solid ${C.border}`, borderRadius: 14, padding: 10, display: "flex", gap: 8, alignItems: "center", boxShadow: "0 -4px 16px rgba(0,0,0,.08)", marginTop: 10 }}>
      <b style={{ flex: 1 }}>송장 입력 {ready.length}/{os.length}건</b>
      <button onClick={go} disabled={!ready.length || busy} style={{ ...BTN44, background: "#7A4BB0", opacity: ready.length && !busy ? 1 : 0.45 }}>{busy ? "처리 중…" : "한 번에 발송"}</button>
    </div>
  </div>;
}
