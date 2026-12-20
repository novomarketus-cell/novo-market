// Vercel runs the functions on a Node where a CommonJS package may not require() an ES module
// (firebase-admin's token check once pulled in jwks-rsa 4 -> jose 6, which is ESM only, and /api died on load).
// Import every endpoint in a child Node with that switched off, so such a dependency cannot come back unnoticed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

for (const file of ["order", "admin", "share"]) {
  test(`api/${file}.js loads when require(esm) is off`, () => {
    const r = spawnSync(process.execPath, [
      "--no-experimental-require-module", "--input-type=module", "-e",
      `const m = await import("./api/${file}.js"); if (typeof m.default !== "function") throw new Error("no default handler");`,
    ], { cwd: new URL("..", import.meta.url), encoding: "utf8", env: { ...process.env, FIRESTORE_EMULATOR_HOST: "" } });
    assert.equal(r.status, 0, (r.stderr || "").split("\n").slice(0, 4).join("\n"));
  });
}

test("firebase-admin's auth module loads when require(esm) is off", () => {
  const r = spawnSync(process.execPath, ["--no-experimental-require-module", "--input-type=module", "-e", `await import("firebase-admin/auth");`], { cwd: new URL("..", import.meta.url), encoding: "utf8" });
  assert.equal(r.status, 0, (r.stderr || "").split("\n").slice(0, 4).join("\n"));
});
