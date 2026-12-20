import { frameImgStyle, needsBackdrop } from "./photoFrame";

// A product photo placed by its saved frame (see photoFrame.js). The parent must be position:relative with overflow:hidden.
// Whole-photo mode gets a blurred copy of the same photo behind it instead of a gray margin.
export default function FramedImg({ m, alt = "", loading, onLoad, dim, hidden, ...rest }) {
  const tone = { opacity: hidden ? 0 : dim ? 0.5 : 1, filter: dim ? "grayscale(1)" : "none" };
  return <>
    {needsBackdrop(m) && <img src={m.url} alt="" aria-hidden="true" loading={loading} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", transform: "scale(1.25)", filter: `blur(14px)${dim ? " grayscale(1)" : ""}`, opacity: hidden ? 0 : dim ? 0.5 : 0.9 }} />}
    <img src={m.url} alt={alt} loading={loading} onLoad={onLoad} {...rest} style={{ position: "absolute", inset: 0, ...frameImgStyle(m), ...tone, transition: "opacity .35s ease", ...(rest.style || {}) }} />
  </>;
}
