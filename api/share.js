// GET /api/share?id=<product id> — the page link-preview bots (KakaoTalk, Instagram/Facebook, iMessage, ...) get for /p/<id>.
// vercel.json sends only those bots here; people get index.html. Reads the product through Firestore's public REST
// endpoint (products are world-readable by rule): no firebase-admin, no key. Any failure still answers 200 with the
// site's common tags. Never cached: the same address gives bots and people different pages.
import { ID_RE, decodeDoc, renderShare, minimalHtml, DEFAULT_TITLE, DEFAULT_DESC, DEFAULT_IMAGE, SITE } from "../server/shareMeta.js";

const TIMEOUT_MS = 2500;
const FIRESTORE = "https://firestore.googleapis.com/v1/projects/novo-market-us/databases/(default)/documents";

const getJson = async (fetchImpl, url) => {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  return r.ok ? r.json() : null;
};
const getText = async (fetchImpl, url) => {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  return r.ok ? r.text() : null;
};

export const createShareHandler = ({ fetchImpl = (...a) => fetch(...a), env = process.env } = {}) => async id => {
  const site = env.SHARE_SITE_ORIGIN || SITE;
  const base = env.SHARE_FIRESTORE_BASE || FIRESTORE;
  const valid = typeof id === "string" && ID_RE.test(id);
  const [indexHtml, product] = await Promise.all([
    getText(fetchImpl, `${site}/index.html`).catch(() => null),
    valid ? getJson(fetchImpl, `${base}/products/${encodeURIComponent(id)}`).then(decodeDoc).catch(() => null) : null,
  ]);
  return renderShare({ id, product, indexHtml });
};

const handler = createShareHandler();

export default async function share(req, res) {
  let html;
  try {
    const raw = req.query?.id ?? new URL(req.url || "/", "http://x").searchParams.get("id");
    html = await handler(Array.isArray(raw) ? raw[0] : raw);
  } catch (e) {
    console.error("share error:", (e && (e.code || e.name)) || typeof e);
    html = minimalHtml({ title: DEFAULT_TITLE, description: DEFAULT_DESC, image: DEFAULT_IMAGE, defaultImage: true, alt: "NOVO MARKET logo", url: `${SITE}/` });
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(html);
}
