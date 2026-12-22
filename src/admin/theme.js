// Admin theme constants shared by the dashboard and the new screens in src/admin/.
export const C = { bg:"#F0F2F5", primary:"#2D5A3D", pLight:"#E8F0EB", accent:"#D4956A", aLight:"#FFF3EB", text:"#1A1A1A", tLight:"#6B7587", border:"#E4E7EC", danger:"#E74C3C", dLight:"#FDEDED", success:"#27AE60", warn:"#F39C12", wLight:"#FFF8E1" };
export const INP = { width:"100%", border:`1px solid ${C.border}`, borderRadius:"8px", padding:"10px 12px", fontSize:"16px", minHeight:44, fontFamily:"'DM Sans',sans-serif", boxSizing:"border-box", outline:"none" };
export const BTN = { border:"none", borderRadius:"8px", cursor:"pointer", fontWeight:600, fontFamily:"'DM Sans',sans-serif", background:C.primary, color:"#FFF", padding:"10px 20px", fontSize:"13px" };
export const BTNS = { ...BTN, padding:"6px 12px", fontSize:"12px" };
export const LBL = { fontSize:12, fontWeight:600, color:C.tLight, display:"block", marginBottom:4 };
// Phone-friendly pieces: every tappable thing is at least 44px tall.
export const TAP = { minHeight:44, fontSize:14 };
export const BTN44 = { ...BTN, ...TAP, padding:"0 16px" };
export const GHOST44 = { ...BTN44, background:"#FFF", color:C.text, border:`1px solid ${C.border}` };
// Square icon-only button and the quiet red one for removing things.
export const ICON44 = { ...GHOST44, width:44, minWidth:44, padding:0 };
export const DANGER44 = { ...GHOST44, color:C.danger, border:`1px solid ${C.danger}66` };
// Order status pills (calmer colours than the old STATUS map, which the clean-up panels still use).
export const PILL = {
  pending_payment: { label: "미입금", bg: "#EEF0F3", fg: "#6B7587" },
  payment_submitted: { label: "입금 확인중", bg: "#FFF3D6", fg: "#B26A00" },
  confirmed: { label: "결제 확인", bg: "#E6F1FA", fg: "#1F6FB2" },
  preparing: { label: "준비중", bg: "#E6F1FA", fg: "#1F6FB2" },
  shipped: { label: "발송됨", bg: "#F1EAF8", fg: "#7A4BB0" },
  delivered: { label: "완료", bg: "#E8F0EB", fg: "#1E7D46" },
  cancelled: { label: "취소", bg: "#EEF0F3", fg: "#6B7587" },
};
