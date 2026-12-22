import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { orderApi, adminApi, ApiError, setAdminTokenSource, setVisitorTokenSource, onSiteClosed, adminSiteStatus, adminSetSite, adminProductSave, adminProductHistory, adminProductRevert } from "../src/api.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; setAdminTokenSource(null); setVisitorTokenSource(null); });
const fakeFetch = (status, body, seen = []) => {
  globalThis.fetch = async (url, init) => {
    seen.push({ url, init });
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
  return seen;
};

test("orderApi posts JSON with the action to /api/order and returns the body", async () => {
  const seen = fakeFetch(200, { view: { status: "pending_payment" } });
  assert.deepEqual(await orderApi("get", { token: "t" }), { view: { status: "pending_payment" } });
  assert.equal(seen[0].url, "/api/order");
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(seen[0].init.body), { action: "get", token: "t" });
  assert.equal(seen[0].init.headers.authorization, undefined);
});

test("a non-200 answer rejects with ApiError carrying code, detail and status", async () => {
  fakeFetch(409, { error: "out_of_stock", detail: { issues: [1] } });
  await assert.rejects(orderApi("create", {}), e => e instanceof ApiError && e.code === "out_of_stock" && e.status === 409 && e.detail.issues[0] === 1);
});

test("an answer without a JSON body still rejects with the status", async () => {
  globalThis.fetch = async () => ({ status: 502, ok: false, json: async () => { throw new SyntaxError("x"); } });
  await assert.rejects(orderApi("get", {}), e => e instanceof ApiError && e.code === "server" && e.status === 502);
});

test("a failed request rejects with code network", async () => {
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(orderApi("get", {}), e => e instanceof ApiError && e.code === "network" && e.status === 0);
});

test("adminApi sends the bearer token from the token source to /api/admin", async () => {
  setAdminTokenSource(async () => "id-token-1");
  const seen = fakeFetch(200, { stock: 3 });
  assert.deepEqual(await adminApi("stock", { productId: "p", delta: 1 }), { stock: 3 });
  assert.equal(seen[0].url, "/api/admin");
  assert.equal(seen[0].init.headers.authorization, "Bearer id-token-1");
});

test("adminApi without a signed-in user rejects with unauthorized and sends nothing", async () => {
  setAdminTokenSource(async () => null);
  const seen = fakeFetch(200, {});
  await assert.rejects(adminApi("stock", {}), e => e instanceof ApiError && e.code === "unauthorized");
  assert.equal(seen.length, 0);
});

test("product history wrappers post the agreed actions", async () => {
  const seen = fakeFetch(200, {});
  setAdminTokenSource(async () => "tok");
  await adminProductSave("p1", { price: 2 });
  await adminProductHistory({ productId: "p1", limit: 5 });
  await adminProductHistory();
  await adminProductRevert("c1");
  assert.deepEqual(seen.map(s => JSON.parse(s.init.body)), [
    { action: "productSave", productId: "p1", patch: { price: 2 } },
    { action: "productHistory", productId: "p1", limit: 5 },
    { action: "productHistory" },
    { action: "productRevert", changeId: "c1" },
  ]);
});

test("orderApi adds the signed-in token when there is one, and none when there is not or it fails", async () => {
  const seen = fakeFetch(200, { open: false });
  setVisitorTokenSource(async () => "admin-token-1");
  await orderApi("site");
  assert.equal(seen[0].init.headers.authorization, "Bearer admin-token-1");
  setVisitorTokenSource(async () => null);
  await orderApi("site");
  assert.equal(seen[1].init.headers.authorization, undefined);
  setVisitorTokenSource(async () => { throw new Error("offline"); });
  await orderApi("site");
  assert.equal(seen[2].init.headers.authorization, undefined);
});

test("a site_closed refusal tells the page, other refusals do not", async () => {
  let closed = 0;
  const off = onSiteClosed(() => { closed += 1; });
  fakeFetch(409, { error: "out_of_stock" });
  await assert.rejects(orderApi("create", {}));
  assert.equal(closed, 0);
  fakeFetch(403, { error: "site_closed" });
  await assert.rejects(orderApi("create", {}), e => e.code === "site_closed");
  assert.equal(closed, 1);
  off();
  await assert.rejects(orderApi("create", {}));
  assert.equal(closed, 1);
});

test("the admin site helpers post siteStatus and siteSet", async () => {
  setAdminTokenSource(async () => "id-token-1");
  const seen = fakeFetch(200, { open: true });
  await adminSiteStatus();
  await adminSetSite(false);
  assert.deepEqual(seen.map(s => JSON.parse(s.init.body)), [{ action: "siteStatus" }, { action: "siteSet", open: false }]);
});
