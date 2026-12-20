// How one product photo sits inside a square (card, thumbnail, cart line). Pure functions: no React, no Firebase.
// A media item may carry x, y (0-100: which point of the photo stays in view), zoom (1-3) and fit ("cover" fills the square, "contain" shows the whole photo).
// A missing or odd value means the old look: centered, filled, 1x.
const num = (v, lo, hi, d) => { const n = typeof v === "string" && v.trim() === "" ? NaN : Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const r1 = n => Math.round(n * 10) / 10;

export const frameOf = m => {
  const o = m && typeof m === "object" ? m : {};
  return { x: num(o.x, 0, 100, 50), y: num(o.y, 0, 100, 50), zoom: num(o.zoom, 1, 3, 1), fit: o.fit === "contain" ? "contain" : "cover" };
};

export const isDefaultFrame = m => { const f = frameOf(m); return f.x === 50 && f.y === 50 && f.zoom === 1 && f.fit === "cover"; };

// The four values to save on a media item. Default values are dropped so untouched photos stay as they were.
export const frameFields = f => {
  const n = frameOf(f);
  return isDefaultFrame(n) ? { x: undefined, y: undefined, zoom: undefined, fit: undefined } : { x: r1(n.x), y: r1(n.y), zoom: r1(n.zoom), fit: n.fit };
};

// Inline style for the <img> that sits inside an overflow:hidden square.
export const frameImgStyle = m => {
  const f = frameOf(m);
  const pos = `${r1(f.x)}% ${r1(f.y)}%`;
  return { width: "100%", height: "100%", display: "block", objectFit: f.fit, objectPosition: pos, ...(f.zoom > 1 ? { transform: `scale(${r1(f.zoom)})`, transformOrigin: pos } : {}) };
};

// Whole photo shown: the leftover edges get a blurred copy of the same photo instead of gray.
export const needsBackdrop = m => frameOf(m).fit === "contain";

// Dragging inside the preview: move the photo by (dx, dy) pixels in a square of `size` pixels. Dragging right shows more of the left, like grabbing the picture.
export const dragFrame = (m, dx, dy, size) => {
  const f = frameOf(m); const s = size > 0 ? size : 1;
  const k = 100 / (s * Math.max(0.5, f.zoom - 0.5));
  return { ...f, x: num(f.x - dx * k, 0, 100, 50), y: num(f.y - dy * k, 0, 100, 50) };
};

export const resetFrame = () => frameOf(null);
