// Link-preview tags for /p/<product id>. Pure functions: no Firebase, no network, no Node-only APIs.
// api/share.js feeds these with a product read from Firestore's public REST endpoint and the site's index.html.
import { basePrice } from "../src/pricing.js";

export const SITE = "https://www.novomarket.us";
export const DEFAULT_TITLE = "NOVO MARKET — Korean Baby & Kids Food";
export const DEFAULT_DESC = "미국에서 받는 한국 이유식·유아식 재료 · Korean baby & kids food, here in the US";
export const DEFAULT_IMAGE = `${SITE}/og-image.jpg`;
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// Link-preview fetchers only (user-agent substrings, case-insensitive). Not the in-app browsers of KakaoTalk
// ("KAKAOTALK", not "kakaotalk-scrap"), Instagram or Facebook, and not search engines.
export const BOT_NAMES = ["kakaotalk-scrap", "facebookexternalhit", "Facebot", "Twitterbot", "Slackbot", "Discordbot", "WhatsApp", "TelegramBot", "LinkedInBot", "Pinterest"];
export const BOT_UA_RE = new RegExp(BOT_NAMES.join("|"), "i");
export const isPreviewBot = ua => BOT_UA_RE.test(String(ua || ""));

// ---- Firestore REST document -> plain object ----
const decodeValue = v => {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decodeValue);
  if ("mapValue" in v) return decodeFields(v.mapValue.fields);
  return null; // null, timestamps, references, geo points: not needed here
};
const decodeFields = fields => Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, decodeValue(v)]));
export const decodeDoc = doc => (doc && typeof doc === "object" && doc.fields ? decodeFields(doc.fields) : null);

// ---- text helpers ----
export const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const clip = (s, n) => { const a = Array.from(String(s ?? "").replace(/\s+/g, " ").trim()); return a.length > n ? a.slice(0, n).join("").trimEnd() + "…" : a.join(""); };
const str = v => (typeof v === "string" ? v.trim() : "");

// Preview data for a product, or null when the site's common preview should be used
// (bad id, no product, hidden product, nothing to call it).
export const previewOf = (id, product) => {
  if (!ID_RE.test(String(id ?? "")) || !product || typeof product !== "object" || product.active === false) return null;
  const ko = str(product.nameKo), en = str(product.nameEn);
  const name = ko || en;
  if (!name) return null;
  const price = basePrice(product);
  const parts = [];
  if (Number.isFinite(price) && price > 0) parts.push(`$${price.toFixed(2)}`);
  if (ko && en) parts.push(en);
  const desc = clip(str(product.descKo) || str(product.descEn), 80);
  parts.push(desc || DEFAULT_DESC);
  const img = (Array.isArray(product.media) ? product.media : []).find(m => m && m.type === "image" && typeof m.url === "string" && /^https:\/\//.test(m.url));
  return {
    title: `${name} · NOVO MARKET`,
    description: parts.join(" · "),
    image: img ? img.url : DEFAULT_IMAGE,
    defaultImage: !img,
    alt: img ? name : "NOVO MARKET logo",
    url: `${SITE}/p/${id}`,
  };
};

const COMMON = { title: DEFAULT_TITLE, description: DEFAULT_DESC, image: DEFAULT_IMAGE, defaultImage: true, alt: "NOVO MARKET logo", url: `${SITE}/` };

// The whole set of preview tags, each once.
export const tagsHtml = m => [
  `<title>${esc(m.title)}</title>`,
  `<meta name="description" content="${esc(m.description)}" />`,
  `<meta property="og:type" content="website" />`,
  `<meta property="og:site_name" content="NOVO MARKET" />`,
  `<meta property="og:title" content="${esc(m.title)}" />`,
  `<meta property="og:description" content="${esc(m.description)}" />`,
  `<meta property="og:url" content="${esc(m.url)}" />`,
  `<meta property="og:image" content="${esc(m.image)}" />`,
  ...(m.defaultImage ? [`<meta property="og:image:width" content="1200" />`, `<meta property="og:image:height" content="630" />`] : []),
  `<meta property="og:image:alt" content="${esc(m.alt)}" />`,
  `<meta property="og:locale" content="ko_KR" />`,
  `<meta property="og:locale:alternate" content="en_US" />`,
  `<meta name="twitter:card" content="summary_large_image" />`,
  `<meta name="twitter:title" content="${esc(m.title)}" />`,
  `<meta name="twitter:description" content="${esc(m.description)}" />`,
  `<meta name="twitter:image" content="${esc(m.image)}" />`,
].join("\n    ");

const STRIP = [/<title\b[^>]*>[\s\S]*?<\/title>/gi, /<meta\b[^>]*\b(?:name|property)\s*=\s*["']?(?:description|og:|twitter:)[^>]*>/gi];

// index.html with its preview tags swapped for the product's; null when it has no </head> to put them in.
export const injectHead = (indexHtml, meta) => {
  let html = String(indexHtml ?? "");
  if (!/<\/head>/i.test(html)) return null;
  for (const re of STRIP) html = html.replace(re, "");
  html = html.replace(/\n[ \t]*(?=\n)/g, ""); // the empty lines the stripped tags leave
  return html.replace(/<\/head>/i, m => `    ${tagsHtml(meta)}\n  ${m}`);
};

// Fallback page when index.html cannot be had: the tags, the name, a link home.
export const minimalHtml = meta => `<!DOCTYPE html>
<html lang="ko"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />
${tagsHtml(meta)}
</head><body><p>${esc(meta.title)}</p><p><a href="/">NOVO MARKET</a></p></body></html>
`;

// The page for /p/<id>. product: decoded product or null; indexHtml: the site's index.html or null.
export const renderShare = ({ id, product, indexHtml }) => {
  const meta = previewOf(id, product);
  if (!meta) return indexHtml && /<\/head>/i.test(indexHtml) ? indexHtml : minimalHtml(COMMON); // common tags: the page as it is
  return (indexHtml && injectHead(indexHtml, meta)) || minimalHtml(meta);
};
