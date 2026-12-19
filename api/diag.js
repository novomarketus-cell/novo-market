// TEMPORARY (release 1 check, removed right after): which Node runs the functions and whether the server
// modules load here. Answers with the Node version and, per module, "ok" or the load error. No data, no key.
export default async function handler(req, res) {
  const out = { node: process.version };
  const tryLoad = async (name, load) => {
    try {
      await load();
      out[name] = "ok";
    } catch (e) {
      out[name] = `${(e && e.code) || (e && e.name) || "error"}: ${String(e && e.message).slice(0, 400)}`;
    }
  };
  await tryLoad("firebase-admin/app", () => import("firebase-admin/app"));
  await tryLoad("firebase-admin/firestore", () => import("firebase-admin/firestore"));
  await tryLoad("firebase-admin/auth", () => import("firebase-admin/auth"));
  await tryLoad("server/http", () => import("../server/http.js"));
  await tryLoad("server/lifecycle", () => import("../server/lifecycle.js"));
  await tryLoad("server/rateLimit", () => import("../server/rateLimit.js"));
  await tryLoad("server/firebaseAdmin", () => import("../server/firebaseAdmin.js"));
  await tryLoad("server/store", () => import("../server/store.js"));
  await tryLoad("api/order", () => import("./order.js"));
  await tryLoad("api/admin", () => import("./admin.js"));
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(out, null, 1));
}
