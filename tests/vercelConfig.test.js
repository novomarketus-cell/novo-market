// vercel.json structure: the page rewrite leaves /api to the server functions and still sends every page
// path (/, /p/<id>, /o/<token>, /admin, unknown addresses) to index.html.
// Sources are matched as Vercel does for these simple patterns: the whole path, case-insensitive.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const matches = (source, path) => new RegExp("^" + source + "$", "i").test(path);
// Rewrites with a `has` condition (the link-preview bot rewrite, tests/sharePreview.test.js) do not apply to a plain visit.
const rewriteTo = path => (config.rewrites || []).find(r => !r.has && matches(r.source, path))?.destination ?? null;

test("page paths, including /p/<id> and unknown addresses, are rewritten to index.html", () => {
  for (const path of ["/", "/admin", "/p/p1", "/p/abc-123", "/o/" + "A".repeat(43), "/no/such/page", "/apiary", "/api"])
    assert.equal(rewriteTo(path), "/index.html", path);
});

test("/api/ paths are not rewritten, so they reach the functions (or 404)", () => {
  for (const path of ["/api/order", "/api/admin", "/api/nope"]) assert.equal(rewriteTo(path), null, path);
});

test("functions, region and headers are set", () => {
  assert.deepEqual(config.functions, { "api/*.js": { maxDuration: 15, includeFiles: "server/fonts/**" } });
  assert.deepEqual(config.regions, ["sfo1"]);
  const headersFor = path => Object.fromEntries((config.headers || []).filter(h => matches(h.source, path)).flatMap(h => h.headers.map(x => [x.key, x.value])));
  assert.deepEqual(headersFor("/api/order"), { "Cache-Control": "no-store" });
  assert.deepEqual(headersFor("/o/abc"), { "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
  assert.deepEqual(headersFor("/p/p1"), {});
});
