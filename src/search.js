// Product search that forgives spacing, case, hyphens, Korean initial consonants and small typos. Pure functions: no React, no Firebase.
// Searched: names (ko/en), brand, category name, tags, description. Not searched: product info fields (ingredients, allergens),
// so an allergen search never lists products that merely contain that ingredient.
//
// Rank (lower is better; ties keep the shop's own order):
//   0 name equals the search   1 name starts with it   2 name contains it (also by initial consonants)
//   3 brand, category or tag contains it   4 description contains it   5 typo match on a name or brand   6 typo match on a tag or category
// Typo rule: the first letter must be right; Latin text allows 1 wrong letter from 4 letters, 2 from 8; Korean is compared as jamo
// (ㅗ/ㅜ count as one letter each) and allows 1 from 8 jamo, 2 from 16. Descriptions are never matched by typo.

const HANGUL = /[가-힣]/;
const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const COMPAT_CONS = /[ㄱ-ㅎ]/;

// lower case, no spaces, hyphens or punctuation: "With-Eat" and "with eat" both become "witheat"
export const norm = s => String(s == null ? "" : s).replace(/[^\u3131-\u3163]+/g, m => m.normalize("NFKC")).toLowerCase().replace(/[^0-9a-z가-힣ㄱ-ㅣ]/g, "");
const initialOf = ch => { const c = ch.charCodeAt(0); return c >= 0xac00 && c <= 0xd7a3 ? CHO[Math.floor((c - 0xac00) / 588)] : ch; };
const jamo = s => s.normalize("NFD");

// does text contain q, where a lone consonant in q (ㅅ) stands for any syllable starting with it? returns the index or -1
const indexOfInitials = (text, q) => {
  for (let i = 0; i + q.length <= text.length; i++) {
    let j = 0;
    while (j < q.length && (q[j] === text[i + j] || (COMPAT_CONS.test(q[j]) && initialOf(text[i + j]) === q[j]))) j++;
    if (j === q.length) return i;
  }
  return -1;
};

// smallest number of edits (≤ max, else max+1) between q and any stretch of text that starts with q's first letter
const fuzzyDistance = (text, q, max) => {
  const m = q.length;
  let best = max + 1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== q[0]) continue;
    let prev = Array.from({ length: m + 1 }, (_, j) => j); // prev[j]: q[0..j) against the text taken so far (none yet)
    for (let l = 1; l <= m + max && i + l <= text.length; l++) {
      const cur = [l];
      for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j - 1] + (q[j - 1] === text[i + l - 1] ? 0 : 1), prev[j] + 1, cur[j - 1] + 1);
      if (cur[m] < best) best = cur[m];
      prev = cur;
    }
  }
  return best;
};
const allowed = (len, korean) => (korean ? (len >= 16 ? 2 : len >= 8 ? 1 : 0) : len >= 8 ? 2 : len >= 4 ? 1 : 0);

const indexOf = (p, cat) => {
  const names = [p.nameKo, p.nameEn].map(norm).filter(Boolean);
  const brand = norm(p.brand);
  const tagsCat = [cat, ...(p.tags || []).map(t => t && t.label)].map(norm).filter(Boolean);
  return { names, brand, tagsCat, desc: [p.descKo, p.descEn].map(norm).filter(Boolean) };
};

// the rank of one product for a search, or null when it does not match
export const scoreProduct = (p, query, catName = "") => {
  const q = norm(query);
  if (!q) return 0;
  const ix = indexOf(p, catName);
  const initials = COMPAT_CONS.test(q);
  const has = (t, s) => (initials ? indexOfInitials(t, s) >= 0 : t.includes(s));
  if (ix.names.some(n => n === q)) return 0;
  if (ix.names.some(n => n.startsWith(q))) return 1;
  if (ix.names.some(n => has(n, q))) return 2;
  if (ix.brand && has(ix.brand, q)) return 3;
  if (ix.tagsCat.some(t => has(t, q))) return 3;
  if (ix.desc.some(d => has(d, q))) return 4;
  if (initials) return null; // initial consonants are matched exactly, not by typo
  const korean = HANGUL.test(q), jq = jamo(q), max = allowed(korean ? jq.length : q.length, korean);
  if (!max) return null;
  const near = list => Math.min(...list.map(t => fuzzyDistance(jamo(t), jq, max)));
  const dn = near([...ix.names, ...(ix.brand ? [ix.brand] : [])]);
  if (dn <= max) return 5 + dn / 10;
  const dt = ix.tagsCat.length ? near(ix.tagsCat) : max + 1;
  return dt <= max ? 6 + dt / 10 : null;
};

// the matching products, best match first; an empty search returns the list as it is
export const searchProducts = (products, query, catNameOf = () => "") => {
  if (!norm(query)) return products;
  return products.map((p, i) => ({ p, i, s: scoreProduct(p, query, catNameOf(p)) })).filter(x => x.s !== null).sort((a, b) => a.s - b.s || a.i - b.i).map(x => x.p);
};
