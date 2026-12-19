import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { clientIp, statusOf, reply, vercelHandler } from "../server/http.js";

test("clientIp prefers x-vercel-forwarded-for, then the first x-forwarded-for, then x-real-ip, else unknown", () => {
  assert.equal(clientIp({ "x-vercel-forwarded-for": "203.0.113.1, 10.0.0.1", "x-forwarded-for": "198.51.100.1", "x-real-ip": "192.0.2.1" }), "203.0.113.1");
  assert.equal(clientIp({ "x-forwarded-for": " 198.51.100.1 , 10.0.0.1", "x-real-ip": "192.0.2.1" }), "198.51.100.1");
  assert.equal(clientIp({ "x-real-ip": "192.0.2.1" }), "192.0.2.1");
  assert.equal(clientIp({}), "unknown");
  assert.equal(clientIp(undefined), "unknown");
  assert.equal(clientIp({ "x-forwarded-for": " , 10.0.0.1" }), "unknown");
  assert.equal(clientIp({ "x-forwarded-for": ["198.51.100.9"] }), "198.51.100.9");
  assert.equal(clientIp({ "x-real-ip": "x".repeat(500) }).length, 64);
});

test("statusOf maps error codes to HTTP statuses", () => {
  assert.equal(statusOf("bad_input"), 400);
  assert.equal(statusOf("bad_action"), 400);
  assert.equal(statusOf("unauthorized"), 401);
  assert.equal(statusOf("forbidden"), 403);
  assert.equal(statusOf("not_found"), 404);
  assert.equal(statusOf("bad_promo"), 404);
  assert.equal(statusOf("rate_limited"), 429);
  assert.equal(statusOf("not_configured"), 503);
  for (const c of ["out_of_stock", "total_changed", "needs_review", "not_payable", "too_many_open", "busy", "promo_min_order", "would_go_negative"]) assert.equal(statusOf(c), 409, c);
});

test("reply turns a store failure into an error body and keeps detail when there is one", () => {
  assert.deepEqual(reply({ ok: false, code: "out_of_stock", detail: { issues: [] } }), { status: 409, body: { error: "out_of_stock", detail: { issues: [] } } });
  assert.deepEqual(reply({ ok: false, code: "not_found" }), { status: 404, body: { error: "not_found" } });
});

// A minimal Node-style request and response.
const fakeReq = ({ method = "POST", headers = { "content-type": "application/json" }, body = "{}", parsed } = {}) => {
  const req = Readable.from(body === null ? [] : [Buffer.from(body)]);
  req.method = method;
  req.headers = headers;
  if (parsed !== undefined) req.body = parsed;
  return req;
};
const fakeRes = () => {
  const res = { statusCode: 200, headers: {}, text: "" };
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.end = t => { res.text = t || ""; res.done = true; };
  return res;
};
const run = async (handle, reqOpts) => {
  const res = fakeRes();
  await vercelHandler(handle)(fakeReq(reqOpts), res);
  return { status: res.statusCode, body: res.text ? JSON.parse(res.text) : null, headers: res.headers };
};

test("vercelHandler passes body, headers, ip and time to handle and sends its answer with no-store", async () => {
  let seen;
  const r = await run(async ctx => { seen = ctx; return { status: 200, body: { hi: 1 } }; }, {
    headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.3" }, body: JSON.stringify({ action: "get" }),
  });
  assert.deepEqual(r.body, { hi: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.match(r.headers["content-type"], /^application\/json/);
  assert.deepEqual(seen.body, { action: "get" });
  assert.equal(seen.ip, "198.51.100.3");
  assert.equal(typeof seen.now, "number");
});

test("vercelHandler uses a body Vercel already parsed", async () => {
  let seen;
  await run(async ctx => { seen = ctx.body; return { status: 200, body: {} }; }, { body: null, parsed: { action: "x" } });
  assert.deepEqual(seen, { action: "x" });
});

test("vercelHandler refuses other methods, other content types, bad JSON and huge bodies without calling handle", async () => {
  let called = 0;
  const h = async () => { called += 1; return { status: 200, body: {} }; };
  assert.equal((await run(h, { method: "GET", body: null })).status, 405);
  assert.equal((await run(h, { headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await run(h, { headers: {} })).status, 415);
  assert.equal((await run(h, { headers: { "content-type": "application/jsonp" } })).status, 415);
  assert.deepEqual((await run(h, { body: "{oops" })).body, { error: "bad_input" });
  assert.equal((await run(h, { body: JSON.stringify({ a: "x".repeat(70000) }) })).status, 413);
  // Vercel hands over a body it already parsed: the limit still applies.
  assert.equal((await run(h, { body: null, parsed: { a: "x".repeat(70000) } })).status, 413);
  assert.equal((await run(h, { body: null, parsed: JSON.stringify({ a: "x".repeat(70000) }) })).status, 413);
  // Multi-byte characters count as bytes.
  assert.equal((await run(h, { body: null, parsed: { a: "가".repeat(30000) } })).status, 413);
  assert.equal(called, 0);
  assert.equal((await run(h, { body: null, parsed: { a: "x".repeat(1000) } })).status, 200);
});

test("NOT_CONFIGURED becomes 503 not_configured; anything else is 500 and only the error kind is logged", async () => {
  assert.deepEqual((await run(async () => { throw new Error("NOT_CONFIGURED"); })).body, { error: "not_configured" });
  assert.equal((await run(async () => { throw new Error("NOT_CONFIGURED"); })).status, 503);
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.map(String).join(" "));
  try {
    const err = new TypeError("secret customer 123 MAPLE ST");
    const r = await run(async () => { throw err; }, { body: JSON.stringify({ email: "x@example.test" }) });
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, { error: "server" });
  } finally { console.error = orig; }
  const text = logged.join("\n");
  assert.ok(text.includes("TypeError"), text);
  assert.ok(!text.includes("MAPLE") && !text.includes("x@example.test"), text);
});
