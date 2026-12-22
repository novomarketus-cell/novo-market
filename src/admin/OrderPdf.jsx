// The order form and receipt PDFs in an order's detail. /api/admin gives the copy that was mailed, or a new one
// (../../server/orderFiles.js). Nothing has a public address: the file arrives as data and is saved from memory.
import React, { useState } from "react";
import { C, GHOST44 } from "./theme";
import { fmtOrderAt } from "./adminLogic";
import { errKo } from "../adminOrders";
import { adminApi } from "../api";
import { PDF_KINDS, canMakePdf } from "../orderPdfRules";

const NAME = { order: "주문서", receipt: "영수증" };
const ICON = { order: "📄", receipt: "🧾" };

const save = ({ filename, data }) => {
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

export function OrderPdfRows({ o, now }) {
  const [busy, setBusy] = useState(""); // "kind" | "kind-new"
  const [note, setNote] = useState(null); // { text } | { error }
  const kinds = PDF_KINDS.filter(k => canMakePdf(o, k) || o.autoMail?.[k]?.state === "sent");
  if (!kinds.length) return null;

  const get = async (kind, fresh) => {
    if (busy) return;
    setBusy(fresh ? `${kind}-new` : kind);
    setNote(null);
    try {
      const file = await adminApi("orderPdf", { orderId: o._docId, kind, ...(fresh ? { fresh: true } : {}) });
      save(file);
      const at = fmtOrderAt(file.sentAt || file.createdAt, Math.max(now, file.createdAt));
      setNote({ text: `✓ ${NAME[kind]} PDF · ${file.sentAt ? "메일로 보낸 것" : "메일로 보내지 않은 새 파일"} · ${at}` });
    } catch (e) {
      setNote({ error: errKo(e) });
    } finally {
      setBusy("");
    }
  };

  return <div>
    <div style={{ fontSize: 11, fontWeight: 700, color: C.tLight, marginBottom: 6, letterSpacing: ".03em" }}>PDF</div>
    <div style={{ display: "grid", gap: 8 }}>
      {kinds.map(kind => <div key={kind} style={{ display: "flex", gap: 8 }}>
        <button onClick={() => get(kind, false)} disabled={!!busy} style={{ ...GHOST44, flex: 1, opacity: busy ? 0.6 : 1 }}>{busy === kind ? "받는 중…" : `${ICON[kind]} ${NAME[kind]} PDF 받기`}</button>
        {canMakePdf(o, kind) && <button onClick={() => get(kind, true)} disabled={!!busy} aria-label={`${NAME[kind]} PDF 새로 만들기`} style={{ ...GHOST44, opacity: busy ? 0.6 : 1 }}>{busy === `${kind}-new` ? "만드는 중…" : "새로 만들기"}</button>}
      </div>)}
      {note && note.text && <div role="status" style={{ fontSize: 13, color: C.tLight }}>{note.text}</div>}
      {note && note.error && <div role="alert" style={{ fontSize: 13, fontWeight: 600, color: C.danger, lineHeight: 1.5 }}>⚠ {note.error}</div>}
    </div>
  </div>;
}
