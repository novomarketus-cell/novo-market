// The customer's order screen: draws the `view` the server returns for an order (api/order.js, server/lifecycle.js publicView).
// It decides nothing about money or stock: it shows what the server says and sends "I sent it" back through onPay.
// The theme (colors, buttons, icons) is handed in as `ui` from novo-market-v2.jsx, so this file has no style constants of its own.
import { useState } from "react";
import { canReorder } from "./reorder.js";

const VENMO = "@novo_market";
const ZELLE = "949-330-9090";

export default function OrderView({ view, t, lang, ui, link, saved, paying, payError, cancelledNow, onPay, onCopy, onSave, onEdit, onCancel, onReorder }) {
  const { C, BTN, BTN_OFF, PILL, INP, LBL, CARD, NOTE, NUM, H2, fmt, Ico, I, statusLabel, trackUrl } = ui;
  const [method, setMethod] = useState(null); // "venmo" | "zelle"
  const [sender, setSender] = useState("");
  const code = view.code || view.orderNum || "";
  const cancelled = view.status === "cancelled";
  const lapsed = view.status === "pending_payment" && view.expired && !cancelled; // payment window over: no payment details
  const pay = view.showPayInfo;
  // How it is handed over now; "changed" when the shop switched it from what was ordered.
  const handOver = view.fulfillMethod || view.deliveryMethod;
  const changed = !!handOver && handOver !== (view.deliveryMethod || "delivery");
  const placed = !pay && !cancelled && !lapsed; // payment sent or later: show the status and the order link
  const when = ms => new Date(ms).toLocaleString(lang === "ko" ? "ko-KR" : "en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const row = (a, b, color, strong, key) => <div key={key} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: strong ? 15 : 13.5, fontWeight: strong ? 700 : 400, padding: "3px 0", color: color || C.txt }}><span>{a}</span><span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{b}</span></div>;
  const copyRow = (label, value, first) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "12px 0", borderTop: first ? "none" : `1px solid ${C.line}` }}>
      <div style={{ minWidth: 0 }}><div style={{ fontSize: 12.5, color: C.mid }}>{label}</div><div style={{ ...NUM, fontSize: 17, marginTop: 4, overflowWrap: "anywhere" }}>{value}</div></div>
      <button type="button" style={{ ...PILL, color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}`, background: C.wh }} onClick={() => onCopy(value)}>{t.copy}</button>
    </div>
  );
  const canSend = !!method && !paying;
  const CALM = { background: C.fill, color: C.mid, borderRadius: 14, padding: "12px 14px", fontSize: 13, lineHeight: 1.6, marginTop: 8 }; // information, not a warning: calm box
  const sms = `sms:?&body=${encodeURIComponent(`${t.ovSmsBody(code)} ${link}`)}`;

  return (
    <div>
      <div style={{ background: cancelled ? C.fill : C.priL, borderRadius: 28, padding: "26px 26px 24px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <div style={{ fontSize: 13.5, color: cancelled ? C.mid : C.priD, fontWeight: 600 }}>{pay ? t.amt : t.total}</div>
          <span style={{ fontSize: 12, fontWeight: 700, borderRadius: 999, padding: "5px 11px", whiteSpace: "nowrap", background: C.wh, color: cancelled ? C.danger : C.priD }}>{lapsed ? t.ovLapsedTag : statusLabel[lang][view.status] || view.status}</span>
        </div>
        <div style={{ ...NUM, fontSize: 40, marginTop: 6, color: cancelled ? C.light : C.ink, textDecoration: cancelled ? "line-through" : "none" }}>{fmt(view.total || 0)}</div>
        <div style={{ fontSize: 13.5, color: C.mid, marginTop: 10 }}>{t.orderNum} <span style={{ color: C.ink, fontWeight: 700 }}>{code}</span></div>
        {(view.refunds || []).map((r, i) => <div key={i} style={{ fontSize: 13.5, fontWeight: 700, color: C.priD, marginTop: 6 }}>{t.ovRefund} {fmt(r.amount)} · {new Date(r.at).toLocaleDateString(lang === "en" ? "en-US" : "ko-KR", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })} · {r.method === "venmo" ? "Venmo" : "Zelle"}</div>)}
        {view.items.length > 0 && <div style={{ borderTop: "1px solid rgba(34,96,58,.14)", marginTop: 14, paddingTop: 10 }}>
          {view.items.map((it, i) => row(`${it.name} × ${it.qty}`, fmt(it.price * it.qty), null, false, i))}
          <div style={{ borderTop: "1px solid rgba(34,96,58,.14)", marginTop: 8, paddingTop: 8 }}>
            {row(t.sub, fmt(view.subtotal || 0))}
            {view.discount > 0 && row(t.disc, `−${fmt(view.discount)}`, C.sale)}
            {row(t.ship, view.shipping > 0 ? fmt(view.shipping) : t.free, view.shipping > 0 ? null : C.priD)}
          </div>
        </div>}
      </div>

      {cancelled && <div role="status" style={{ ...NOTE, background: C.dangerL, color: C.danger, fontWeight: 600, marginTop: 14 }}>{cancelledNow ? t.ovCancelledNow : t.ovCancelled}</div>}
      {lapsed && <div role="status" style={{ ...NOTE, background: C.dangerL, color: C.danger, fontWeight: 600, marginTop: 14 }}>{t.ovLapsed}</div>}

      {(view.canEdit || view.canCancel || (!cancelled && view.status !== "pending_payment")) && (
        <div style={{ marginTop: 14, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {view.canEdit && onEdit && <button type="button" onClick={onEdit} style={{ ...PILL, color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}` }}>{t.editBtn}</button>}
          {view.canCancel && onCancel && <button type="button" onClick={onCancel} style={{ ...PILL, color: C.danger, boxShadow: `inset 0 0 0 1.5px ${C.danger}` }}>{t.cancelOrderBtn}</button>}
          {!cancelled && view.status !== "pending_payment" && <span style={{ fontSize: 12.5, color: C.mid, lineHeight: 1.5 }}>{t.cancelOnlyBefore}</span>}
        </div>
      )}

      {onReorder && canReorder(view) && <button type="button" onClick={onReorder} style={{ ...BTN, width: "100%", marginTop: 14 }}>{t.reorderBtn}</button>}

      {pay && (
        <>
          <div style={{ ...NOTE, marginTop: 14 }}>
            {view.payDeadline ? <div style={{ fontWeight: 600 }}>{t.ovDeadline(when(view.payDeadline))}</div> : null}
            <div style={{ marginTop: view.payDeadline ? 4 : 0 }}>{t.ovPackNote}</div>
          </div>
          {handOver === "delivery" && <div style={CALM}>{t.shipWhen}<br />{t.shipTrack}</div>}
          {handOver === "buena_park" && <div style={CALM}>{t.bpAddr}<br />{t.bpHours}</div>}
          {handOver === "irvine" && <div style={CALM}>{t.dropOff}</div>}
          {handOver === "irvine_pickup" && <div style={CALM}>{t.ipLater}</div>}
          <h2 style={{ ...H2, margin: "28px 2px 10px" }}>{t.step1}</h2>
          <div role="group" aria-label={t.step1} style={{ display: "flex", gap: 6, background: C.fill, borderRadius: 999, padding: 4 }}>
            {[["venmo", "Venmo"], ["zelle", "Zelle"]].map(([k, label]) => (
              <button type="button" key={k} aria-pressed={method === k} onClick={() => setMethod(k)}
                style={{ ...PILL, flex: 1, fontSize: 15, fontWeight: 700, padding: "12px 10px", background: method === k ? C.pri : "transparent", color: method === k ? C.wh : C.ink }}>{label}</button>
            ))}
          </div>
          {method && (
            <>
              <h2 style={{ ...H2, margin: "28px 2px 10px" }}>{t.step2}</h2>
              <div style={{ ...CARD, padding: "2px 14px 2px 16px" }}>
                {copyRow(method === "venmo" ? "Venmo" : "Zelle", method === "venmo" ? VENMO : ZELLE, true)}
                {copyRow(t.orderNum, code)}
                {copyRow(t.amt, view.total.toFixed(2))}
              </div>
              <div style={{ ...NOTE, marginTop: 10, fontWeight: 600 }}>{t.memo}: {code}</div>
              <h2 style={{ ...H2, margin: "28px 2px 10px" }}>{t.step3}</h2>
              <label style={LBL} htmlFor="f-sender">{t.senderName}</label>
              <input id="f-sender" className="nv-inp" style={INP} value={sender} maxLength={60} onChange={e => setSender(e.target.value)} placeholder={t.senderPh} autoComplete="off" />
              <div style={{ fontSize: 12.5, color: C.mid, margin: "6px 0 0 2px", lineHeight: 1.5 }}>{t.senderHint}</div>
            </>
          )}
          {payError && <div role="alert" style={{ ...NOTE, background: C.dangerL, color: C.danger, fontWeight: 600, marginTop: 14 }}>{payError}</div>}
          <button type="button" onClick={() => canSend && onPay(method, sender.trim())} disabled={!canSend}
            style={{ ...BTN, width: "100%", marginTop: 26, ...(canSend ? {} : BTN_OFF) }}>{paying ? t.paying : t.paidBtn}</button>
          {!method && <div style={{ fontSize: 12.5, color: C.mid, textAlign: "center", marginTop: 8 }}>{t.pickMethod}</div>}
        </>
      )}

      {/* After payment the page says how it is handed over only when the shop changed it from what was ordered */}
      {changed && !pay && ["confirmed", "preparing"].includes(view.status) && (
        <div style={{ ...CALM, marginTop: 14 }}>
          <strong style={{ color: C.ink }}>{t.ovChanged}</strong><br />
          {handOver === "delivery" && <>{t.byParcel}<br />{t.shipTrack}</>}
          {handOver === "buena_park" && <>{t.bpAddr}<br />{t.bpHours}</>}
          {handOver === "irvine" && t.dropOff}
          {handOver === "irvine_pickup" && t.ipLater}
        </div>
      )}
      {/* An Irvine pickup has no address of ours to look up: keep saying that the place and time come later */}
      {handOver === "irvine_pickup" && !changed && !pay && ["payment_submitted", "confirmed", "preparing"].includes(view.status) && (
        <div style={{ ...CALM, marginTop: 14 }}>{t.ipLater}</div>
      )}

      {placed && (
        <>
          {view.status === "payment_submitted" && <div role="status" style={{ ...NOTE, background: C.priL, color: C.priD, fontWeight: 600, marginTop: 14 }}>{t.paidOk}. {t.ovPaidSub}</div>}
          {view.trackingNum && <button type="button" onClick={() => window.open(trackUrl(view.trackingNum), "_blank", "noopener")} style={{ ...PILL, marginTop: 14, color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}`, display: "inline-flex", alignItems: "center", gap: 4 }}>{t.track} {view.trackingNum}<Ico size={14}>{I.next}</Ico></button>}
          <div style={{ ...CARD, padding: "16px 16px 14px", marginTop: 18 }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{t.ovLinkTitle}</div>
            <div style={{ fontSize: 13, color: C.mid, marginTop: 4, lineHeight: 1.5 }}>{t.ovLinkNote}{view.emailed ? ` ${t.ovLinkMailed}` : ""}</div>
            <div style={{ ...NUM, fontSize: 12.5, fontWeight: 600, background: C.fill, borderRadius: 12, padding: "10px 12px", marginTop: 10, overflowWrap: "anywhere", userSelect: "all" }}>{link}</div>
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button type="button" onClick={() => onCopy(link)} style={{ ...PILL, color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}` }}>{t.ovCopyLink}</button>
              <a href={sms} style={{ ...PILL, color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}`, textDecoration: "none", display: "inline-block" }}>{t.ovTextMe}</a>
            </div>
            <div style={{ fontSize: 12.5, color: saved ? C.priD : C.mid, marginTop: 10, display: "flex", alignItems: "center", gap: 6 }}>{saved && <Ico size={14} sw={2.4}>{I.check}</Ico>}{saved ? t.ovSaved : t.ovNotSaved}{!saved && onSave && <button type="button" onClick={onSave} style={{ ...PILL, padding: "4px 10px", fontSize: 12.5, color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}` }}>{t.ovSave}</button>}</div>
          </div>
        </>
      )}
    </div>
  );
}
