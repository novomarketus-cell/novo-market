import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev server only (`apply: "serve"`): answers /api/order and /api/admin on the same port by loading api/*.js,
// so `npm run dev:emu` needs no second server. A production build never includes this code or api/.
// Without the Firestore emulator it answers 503, so a local run never writes to the real project.
const devApi = () => ({
  name: "novo-dev-api",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const path = (req.url || "").split("?")[0];
      if (path !== "/api" && !path.startsWith("/api/")) return next();
      const json = (status, body) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify(body));
      };
      const name = { "/api/order": "order", "/api/admin": "admin" }[path];
      if (!name) return json(404, { error: "not_found" });
      if (!process.env.FIRESTORE_EMULATOR_HOST) return json(503, { error: "not_configured" });
      try {
        const mod = await server.ssrLoadModule(`/api/${name}.js`);
        await mod.default(req, res);
      } catch (e) {
        console.error("dev api error:", (e && (e.code || e.name)) || typeof e);
        if (!res.headersSent) json(500, { error: "server" });
      }
    });
  },
});

export default defineConfig({
  plugins: [react(), devApi()],
  build: {
    outDir: "dist",
  },
});
