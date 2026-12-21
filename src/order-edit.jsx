// The customer's "change this order" screen: change quantities, remove items, add items, and see the new total before saving.
// It decides nothing about money or stock: the preview is the same computeTotals the server runs, and Save sends the lines to the server
// (orderApi "edit" via onSave), which prices them and holds or gives back the stock. Theme and small pieces come in as `ui`.
import { useState, useMemo, useEffect } from "react";
import { computeTotals } from "./totals";
import { lineStep } from "./cart";
import { lineKey, editLinesOf, capOf, setLineQty, addOne, sameLines } from "./orderEdit";

export default function EditOrder({ view, products, catalog, t, lang, ui, saving, error, onSave, onCancelOrder }) {
  const { C, BTN, BTN_OFF, PILL, INP, CARD, NOTE, NUM, H2, fmt, Ico, I, stepper, pName, priceOf } = ui;
  const prev = view.items;
  const [lines, setLines] = useState(() => editLinesOf(prev));
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [pickNote, setPickNote] = useState(null);
  const [ackTotal, setAckTotal] = useState(null); // the new total the server named after total_changed; sent with the next Save
  useEffect(() => { if (error && error.kind === "total_changed" && error.detail && Number.isFinite(error.detail.total)) setAckTotal(error.detail.total); }, [error]);
  const change = next => { setLines(next); setAckTotal(null); setPickNote(null); };

  const quote = useMemo(() => (lines.length === 0 ? { ok: false, code: "empty" } : computeTotals({ products, lines, prevLines: prev, promo: view.promo, deliveryMethod: view.deliveryMethod, shipRate: view.shipRate, lang: view.lang })), [products, lines, view]);
  const dirty = !sameLines(lines, editLinesOf(prev));
  const empty = lines.length === 0;
  const canSave = dirty && quote.ok && !saving;
  const unit = l => (quote.ok ? (quote.items.find(it => lineKey(it) === lineKey(l)) || {}).price : (prev.find(it => lineKey(it) === lineKey(l)) || {}).price) || 0;
  const nameOf = l => {
    const p = products.find(x => x.id === l.id);
    const old = prev.find(it => lineKey(it) === lineKey(l));
    return p ? `${pName(p)}${l.variant ? ` (${l.variant})` : ""}` : (old ? old.name : l.id);
  };
  const row = (a, b, color, strong, key) => <div key={key} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: strong ? 16 : 13.5, fontWeight: strong ? 700 : 400, padding: "3px 0", color: color || C.txt }}><span>{a}</span><span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{b}</span></div>;

  const add = (p, v) => {
    const r = addOne(lines, products, p, v, prev);
    if (r.reason === "no_price") setPickNote(t.optNotReady);
    else if (r.reason === "sold_out") setPickNote(t.editSoldOut);
    else change(r.lines);
  };
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (catalog || []).filter(p => !s || [p.nameKo, p.nameEn, p.brand].filter(Boolean).some(f => String(f).toLowerCase().includes(s)));
  }, [catalog, q]);

  const packQty = quote.code === "pack_step" ? quote.detail : null;
  const why = !quote.ok && !empty ? (quote.code === "min_qty" ? t.eMin : packQty ? t.packNote(packQty.packStep, packQty.qty) : quote.code === "promo_min_order" ? t.ePromoMin(fmt(Number(quote.detail && quote.detail.minOrder) || 0)) : t.eGone) : null;
  const kind = error && error.kind;
  const errText = kind === "network" ? t.eNetwork : kind === "rate_limited" ? t.eRate : kind === "min_qty" ? t.eMin : kind === "pack_step" ? t.ePack : kind === "unknown_product" ? t.eGone : kind === "total_changed" ? t.eTotalChanged(fmt(Number(error.detail && error.detail.total) || 0)) : kind === "generic" ? t.eGeneric : null;
  const issues = kind === "out_of_stock" ? (error.detail && error.detail.issues) || [] : null;

  return (
    <div>
      <div style={{ ...CARD, padding: "6px 16px" }}>
        {lines.map((l, i) => {
          const cap = capOf(products, l, prev);
          const st = lineStep(products.find(x => x.id === l.id));
          return (
            <div key={lineKey(l)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 0", borderTop: i ? `1px solid ${C.line}` : "none" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14.5, fontWeight: 600, overflowWrap: "anywhere" }}>{nameOf(l)}</div>
                <div style={{ fontSize: 13, color: C.mid, marginTop: 3 }}>{fmt(unit(l))} × {l.qty} = <span style={{ color: C.ink, fontWeight: 600 }}>{fmt(Math.round(unit(l) * l.qty * 100) / 100)}</span></div>
                {l.qty > cap && <div style={{ fontSize: 12.5, color: C.danger, fontWeight: 600, marginTop: 3 }}>{cap > 0 ? t.stockLeft(cap) : t.outOfStock}</div>}
              </div>
              {stepper(l.qty, () => change(setLineQty(lines, lineKey(l), l.qty - st)), () => change(setLineQty(lines, lineKey(l), l.qty + st)), { small: true, incOff: l.qty + st > cap, labels: [t.dec, t.inc] })}
            </div>
          );
        })}
        {empty && <div style={{ padding: "16px 0", fontSize: 14, color: C.mid }}>{t.editNone}</div>}
      </div>

      <button type="button" onClick={() => { setAdding(a => !a); setPickNote(null); }} aria-expanded={adding}
        style={{ ...PILL, marginTop: 12, color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}`, display: "inline-flex", alignItems: "center", gap: 6 }}><Ico size={15}>{I.plus}</Ico>{t.editAdd}</button>
      {adding && (
        <div style={{ ...CARD, padding: 14, marginTop: 10 }}>
          <input className="nv-inp" style={INP} value={q} onChange={e => setQ(e.target.value)} placeholder={t.editSearch} aria-label={t.editSearch} autoComplete="off" />
          {pickNote && <div role="status" style={{ ...NOTE, marginTop: 10, fontWeight: 600 }}>{pickNote}</div>}
          <div style={{ maxHeight: 340, overflowY: "auto", marginTop: 8 }}>
            {shown.length === 0 && <div style={{ padding: "14px 2px", fontSize: 14, color: C.mid }}>{t.editNoMatch}</div>}
            {shown.map(p => {
              const vs = p.variants && p.variants.length ? p.variants : null;
              return (
                <div key={p.id} style={{ padding: "11px 2px", borderTop: `1px solid ${C.line}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{pName(p)}</div>
                      <div style={{ fontSize: 12.5, color: C.mid, marginTop: 2 }}>{vs ? t.editFrom(fmt(priceOf(p))) : fmt(priceOf(p))}</div>
                    </div>
                    {!vs && <button type="button" onClick={() => add(p, null)} style={{ ...PILL, color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}` }}>{t.editAddOne}</button>}
                  </div>
                  {vs && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                    {vs.map(v => {
                      const gone = (Number(v.stock ?? p.stock) || 0) <= 0;
                      return <button type="button" key={v.label} onClick={() => !gone && add(p, v)} disabled={gone} aria-label={`${pName(p)} ${v.label}${gone ? ` · ${t.outOfStock}` : ""}`}
                        style={{ ...PILL, fontSize: 12.5, padding: "7px 12px", ...(gone ? { background: C.fill, color: C.light, cursor: "default" } : { color: C.pri, boxShadow: `inset 0 0 0 1.5px ${C.pri}` }) }}>{v.label}{gone ? ` · ${t.outOfStock}` : ""}</button>;
                    })}
                  </div>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div style={{ ...CARD, padding: "14px 16px", marginTop: 16 }}>
        {quote.ok ? <>
          {row(t.sub, fmt(quote.subtotal))}
          {quote.discount > 0 && row(t.disc, `−${fmt(quote.discount)}`, C.sale)}
          {row(t.ship, quote.shipping > 0 ? fmt(quote.shipping) : t.free, quote.shipping > 0 ? null : C.priD)}
          <div style={{ borderTop: `1px solid ${C.line}`, margin: "8px 0 4px" }} />
          {row(t.editNew, <span style={{ ...NUM, fontSize: 20 }}>{fmt(quote.total)}</span>, C.ink, true)}
          {dirty && row(t.editWas, fmt(view.total || 0), C.mid)}
        </> : empty ? row(t.editNew, fmt(0), C.mid, true) : <div style={{ fontSize: 14, color: C.mid }}>{t.editNoTotal}</div>}
      </div>

      {why && <div role="alert" style={{ ...NOTE, background: C.dangerL, color: C.danger, fontWeight: 600, marginTop: 12 }}>{why}</div>}
      {errText && <div role="alert" style={{ ...NOTE, background: kind === "total_changed" ? C.note : C.dangerL, color: kind === "total_changed" ? C.noteInk : C.danger, fontWeight: 600, marginTop: 12 }}>{errText}</div>}
      {issues && <div role="alert" style={{ ...NOTE, background: C.dangerL, color: C.danger, marginTop: 12 }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>{t.stockIssue}</div>
        {issues.map((it, i) => <div key={i}>{it.name || it.id}: {it.available > 0 ? t.stockLeft(it.available) : t.outOfStock}</div>)}
        <div style={{ marginTop: 6, color: C.txt }}>{t.editStockFix}</div>
      </div>}

      {empty
        ? <button type="button" onClick={onCancelOrder} disabled={saving} style={{ ...BTN, width: "100%", marginTop: 20, background: C.danger }}>{t.cancelOrderBtn}</button>
        : <button type="button" onClick={() => canSave && onSave(lines, ackTotal != null ? ackTotal : quote.total)} disabled={!canSave} style={{ ...BTN, width: "100%", marginTop: 20, ...(canSave ? {} : BTN_OFF) }}>{saving ? t.editSaving : t.editSave}</button>}
      {!empty && !dirty && <div style={{ fontSize: 12.5, color: C.mid, textAlign: "center", marginTop: 8 }}>{t.editNoChange}</div>}
    </div>
  );
}
