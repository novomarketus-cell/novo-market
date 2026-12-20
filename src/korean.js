// 은/는 by the last Hangul syllable of a name, skipping a trailing bracketed part ("딸기(냉동)" -> 딸기) and trailing symbols.
// A name that does not end in Hangul after that falls back to "은(는)".
export const eunNeun = n => {
  const s = String(n == null ? "" : n).trim();
  // Skip trailing bracketed parts first, then any trailing symbols, then look at the last character.
  let t = s;
  for (;;) { const u = t.replace(/[\s([{（［]*[([{（［][^)\]}）］]*[)\]}）］]\s*$/, "").replace(/[\s.,!?~·:;"'’”)\]}）］\-_/+*&%#@]+$/, ""); if (u === t) break; t = u; }
  const ch = t.slice(-1); const c = ch ? ch.charCodeAt(0) : 0;
  return c >= 0xAC00 && c <= 0xD7A3 ? ((c - 0xAC00) % 28 ? "은" : "는") : "은(는)";
};
