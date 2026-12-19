// Storage rules (unchanged since phase 0). The Firestore rules are covered by phase1.test.js.
import { test, before, after } from "node:test";
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import { ref, uploadBytes, getBytes } from "firebase/storage";

let env, anon, user, admin;
const bytes = () => new Uint8Array([1, 2, 3]);
const st = (ctx) => ctx.storage();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-novo",
    storage: { rules: readFileSync("storage.rules", "utf8") },
  });
  anon = env.unauthenticatedContext();
  user = env.authenticatedContext("u1");
  admin = env.authenticatedContext("a1", { admin: true });
});

after(async () => {
  await env.cleanup();
});

// Reset data before each test so tests do not depend on each other.
async function seed() {
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadBytes(ref(ctx.storage(), "products/p1/0.jpg"), bytes(), { contentType: "image/jpeg" });
  });
}

const t = (name, fn) => test(name, async () => { await seed(); await fn(); });

t("storage: anyone reads product media", async () => {
  await assertSucceeds(getBytes(ref(st(anon), "products/p1/0.jpg")));
});

t("storage: admin uploads an image and a video", async () => {
  await assertSucceeds(
    uploadBytes(ref(st(admin), "products/p1/1.jpg"), bytes(), { contentType: "image/jpeg" }),
  );
  await assertSucceeds(
    uploadBytes(ref(st(admin), "products/p1/v.mp4"), bytes(), { contentType: "video/mp4" }),
  );
});

t("storage: admin uploads a quicktime video", async () => {
  await assertSucceeds(
    uploadBytes(ref(st(admin), "products/p1/q.mov"), bytes(), { contentType: "video/quicktime" }),
  );
});

t("storage: admin cannot upload html", async () => {
  await assertFails(
    uploadBytes(ref(st(admin), "products/p1/x.html"), bytes(), { contentType: "text/html" }),
  );
});

t("storage: anon and non-admin cannot upload", async () => {
  await assertFails(
    uploadBytes(ref(st(anon), "products/p1/2.jpg"), bytes(), { contentType: "image/jpeg" }),
  );
  await assertFails(
    uploadBytes(ref(st(user), "products/p1/2.jpg"), bytes(), { contentType: "image/jpeg" }),
  );
});

t("storage: nothing outside products/", async () => {
  await assertFails(
    uploadBytes(ref(st(admin), "other/x.jpg"), bytes(), { contentType: "image/jpeg" }),
  );
});

t("storage: a claim of the string admin: \"true\" cannot upload", async () => {
  const s = st(env.authenticatedContext("s1", { admin: "true" }));
  await assertFails(uploadBytes(ref(s, "products/p1/3.jpg"), bytes(), { contentType: "image/jpeg" }));
});
