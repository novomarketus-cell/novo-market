// Link previews for /p/<id>: the bot rewrite in vercel.json, the tags, and the api/share.js handler (fake fetch only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { previewOf, tagsHtml, injectHead, renderShare, isPreviewBot, esc, decodeDoc, DEFAULT_TITLE } from "../server/shareMeta.js";
import share, { createShareHandler } from "../api/share.js";

const INDEX = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const IMG = "https://firebasestorage.googleapis.com/v0/b/x/o/a.jpg?alt=media&token=t";
const prod = (o = {}) => ({ nameKo: "소고기 이유식", nameEn: "Beef Puree", price: 12.5, descKo: "부드러운 소고기\n이유식입니다", media: [{ type: "video", url: "https://v/x.mp4" }, { type: "image", url: IMG }], ...o });
const count = (html, re) => (html.match(re) || []).length;

// ---- vercel.json ----
const cfg = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const botRule = cfg.rewrites.find(r => r.has);
const botRe = new RegExp("^" + botRule.has[0].value + "$");
const UA = {
  kakaoScrap: "kakaotalk-scrap/1.0 (+https://devtalk.kakao.com/)",
  facebook: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  facebot: "Facebot", twitter: "Twitterbot/1.0", slack: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  discord: "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)", whatsapp: "WhatsApp/2.23.20.0 A",
  telegram: "TelegramBot (like TwitterBot)", linkedin: "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)",
  pinterest: "Pinterest/0.2 (+http://www.pinterest.com/bot.html)", upper: "FACEBOOKEXTERNALHIT/1.1",
};
const HUMAN = {
  kakaoApp: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.4.3",
  kakaoAndroid: "Mozilla/5.0 (Linux; Android 13; SM-S918N Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36;KAKAOTALK 2410530",
  instagram: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21C62 Instagram 315.0.0.28.109 (iPhone14,5; iOS 17_2; en_US; en-US; scale=3.00; 1170x2532; 551290440)",
  fbApp: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21C62 [FBAN/FBIOS;FBAV/450.0.0.38.108;FBBV/565;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.2;FBSS/3;FBID/phone;FBLC/en_US]",
  fbAndroid: "Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/440.0.0.33.113;]",
  safari: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
  androidChrome: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  desktopChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
};

test("the bot rewrite catches link-preview bots (case-insensitive) and only them", () => {
  for (const [k, ua] of Object.entries(UA)) { assert.ok(botRe.test(ua), `rewrite: ${k}`); assert.ok(isPreviewBot(ua), `isPreviewBot: ${k}`); }
  for (const [k, ua] of Object.entries(HUMAN)) { assert.ok(!botRe.test(ua), `rewrite: ${k}`); assert.ok(!isPreviewBot(ua), `isPreviewBot: ${k}`); }
  assert.ok(!botRe.test(""));
});

test("the bot rewrite goes to the share function with the product id, and comes before the catch-all", () => {
  assert.equal(botRule.source, "/p/:id");
  assert.equal(botRule.destination, "/api/share?id=:id");
  assert.deepEqual(botRule.has.map(h => [h.type, h.key]), [["header", "user-agent"]]);
  const all = cfg.rewrites.findIndex(r => r.destination === "/index.html");
  assert.ok(all > cfg.rewrites.indexOf(botRule));
});

// ---- tags ----
test("a normal product: Korean name, price, English name and description, first image", () => {
  const m = previewOf("p1", prod());
  assert.equal(m.title, "소고기 이유식 · NOVO MARKET");
  assert.equal(m.description, "$12.50 · Beef Puree · 부드러운 소고기 이유식입니다");
  assert.equal(m.image, IMG);
  assert.equal(m.url, "https://www.novomarket.us/p/p1");
  assert.ok(!tagsHtml(m).includes("og:image:width"));
});

test("a sale product shows the sale price", () => {
  assert.match(previewOf("p1", prod({ sale: true, salePrice: 9.99 })).description, /^\$9\.99 · /);
  assert.match(previewOf("p1", prod({ sale: false, salePrice: 9.99 })).description, /^\$12\.50 · /);
});

test("no photo: site image with its size tags; no description: site text; long description cut near 80", () => {
  const m = previewOf("p1", prod({ media: [{ type: "video", url: "https://v/x.mp4" }], descKo: "", descEn: "" }));
  assert.equal(m.image, "https://www.novomarket.us/og-image.jpg");
  assert.match(m.description, /미국에서 받는 한국 이유식/);
  assert.match(tagsHtml(m), /og:image:width" content="1200"/);
  const long = previewOf("p1", prod({ descKo: "가".repeat(200) })).description.split(" · ").pop();
  assert.equal(Array.from(long).length, 81);
  assert.ok(long.endsWith("…"));
});

test("hidden, missing, nameless products and bad ids get the common preview", () => {
  for (const [id, p] of [["p1", prod({ active: false })], ["p1", null], ["p1", {}], ["../x", prod()], ["a".repeat(65), prod()], ["", prod()], [undefined, prod()]])
    assert.equal(previewOf(id, p), null, String(id));
  assert.equal(renderShare({ id: "p1", product: null, indexHtml: INDEX }), INDEX);
  assert.match(renderShare({ id: "p1", product: null, indexHtml: null }), new RegExp(esc(DEFAULT_TITLE).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("text is escaped for attributes", () => {
  const html = renderShare({ id: "p1", product: prod({ nameKo: `A "q" <b> & 'x'`, descKo: `"><script>alert(1)</script>` }), indexHtml: INDEX });
  assert.ok(!html.includes("<script>alert"));
  assert.ok(!html.includes(`A "q"`));
  assert.match(html, /A &quot;q&quot; &lt;b&gt; &amp; &#39;x&#39; · NOVO MARKET/);
});

test("index.html: old preview tags are gone, every new one is there exactly once, the rest stays", () => {
  const html = renderShare({ id: "p1", product: prod(), indexHtml: INDEX });
  assert.equal(count(html, /<title/g), 1);
  assert.equal(count(html, /name="description"/g), 1);
  for (const k of ["og:type", "og:site_name", "og:title", "og:description", "og:url", "og:image", "og:image:alt", "og:locale", "og:locale:alternate", "twitter:card", "twitter:title", "twitter:description", "twitter:image"])
    assert.equal(count(html, new RegExp(`(?:property|name)="${k}"`, "g")), 1, k);
  assert.equal(count(html, /og:image:width/g), 0);
  assert.ok(!html.includes("Korean Baby & Kids Food"));
  assert.equal(count(html, /og-image\.jpg/g), 0);
  for (const keep of ['<div id="root">', 'src="/src/main.jsx"', 'name="theme-color"', 'rel="apple-touch-icon"', 'name="viewport"', "</html>"]) assert.ok(html.includes(keep), keep);
  assert.equal(injectHead("<html><body></body></html>", previewOf("p1", prod())), null);
});

test("Firestore REST values decode", () => {
  const doc = { fields: { nameKo: { stringValue: "x" }, price: { integerValue: "5" }, sale: { booleanValue: true }, salePrice: { doubleValue: 3.5 }, media: { arrayValue: { values: [{ mapValue: { fields: { type: { stringValue: "image" }, url: { stringValue: IMG } } } }] } }, none: { nullValue: null } } };
  const p = decodeDoc(doc);
  assert.deepEqual([p.nameKo, p.price, p.sale, p.salePrice, p.media[0].type, p.none], ["x", 5, true, 3.5, "image", null]);
  assert.match(previewOf("p1", p).description, /^\$3\.50/);
  assert.equal(decodeDoc({}), null);
});

// ---- handler, with a fake fetch ----
const fakeFetch = ({ product, index = INDEX, productStatus = 200, indexStatus = 200, throwOn } = {}) => {
  const calls = [];
  const f = async url => {
    calls.push(String(url));
    if (throwOn && url.includes(throwOn)) throw new Error("timeout");
    const isIndex = url.endsWith("/index.html");
    const status = isIndex ? indexStatus : productStatus;
    return { ok: status === 200, status, text: async () => index, json: async () => ({ fields: Object.fromEntries(Object.entries(product || {}).map(([k, v]) => [k, typeof v === "string" ? { stringValue: v } : typeof v === "number" ? { doubleValue: v } : v])) }) };
  };
  f.calls = calls; return f;
};
const ENV = { SHARE_FIRESTORE_BASE: "http://fake/docs", SHARE_SITE_ORIGIN: "http://fake-site" };

test("handler: product page; the id reaches the fake Firestore URL, nothing real is contacted", async () => {
  const f = fakeFetch({ product: { nameKo: "김치", price: 7 } });
  const html = await createShareHandler({ fetchImpl: f, env: ENV })("kimchi_1");
  assert.match(html, /<title>김치 · NOVO MARKET<\/title>/);
  assert.deepEqual(f.calls.sort(), ["http://fake-site/index.html", "http://fake/docs/products/kimchi_1"]);
});

test("handler: every failure still gives a page with the common tags", async () => {
  const common = x => { assert.match(x, /<title>NOVO MARKET — Korean Baby/); assert.equal(count(x, /og:title/g), 1); };
  const bad = fakeFetch({ product: { nameKo: "x" } });
  common(await createShareHandler({ fetchImpl: bad, env: ENV })("../etc"));
  assert.deepEqual(bad.calls, ["http://fake-site/index.html"]); // a bad id never reaches Firestore
  common(await createShareHandler({ fetchImpl: fakeFetch({ productStatus: 404 }), env: ENV })("nope"));
  common(await createShareHandler({ fetchImpl: fakeFetch({ throwOn: "/docs/" }), env: ENV })("p1"));
  common(await createShareHandler({ fetchImpl: fakeFetch({ product: { nameKo: "x", active: { booleanValue: false } } }), env: ENV })("p1"));
  const noIndex = await createShareHandler({ fetchImpl: fakeFetch({ product: { nameKo: "김치" }, indexStatus: 500 }), env: ENV })("p1");
  assert.match(noIndex, /<title>김치 · NOVO MARKET<\/title>/); // minimal page
  assert.match(noIndex, /href="\/"/);
  common(await createShareHandler({ fetchImpl: fakeFetch({ throwOn: "/" }), env: ENV })("p1"));
});

test("endpoint: 200, html, never cached, id read from the query", async () => {
  const headers = {}; let out = "", status = 0;
  const res = { setHeader: (k, v) => { headers[k] = v; }, end: s => { out = s; }, set statusCode(v) { status = v; } };
  const orig = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); }; // the default handler must not reach the network here
  try { await share({ query: { id: "p1" }, url: "/api/share?id=p1" }, res); } finally { globalThis.fetch = orig; }
  assert.equal(status, 200);
  assert.equal(headers["Cache-Control"], "no-store");
  assert.match(headers["Content-Type"], /^text\/html/);
  assert.match(out, /NOVO MARKET/);
});
