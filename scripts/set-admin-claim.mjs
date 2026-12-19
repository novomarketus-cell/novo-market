// Gives one Firebase account the custom claim `admin: true`, which the admin page and the rules check.
// Usage: node scripts/set-admin-claim.mjs <email>
// Needs GOOGLE_APPLICATION_CREDENTIALS (path to a service account key kept outside the repo)
// or FIREBASE_AUTH_EMULATOR_HOST (local emulator). Never prints the key.
import { fileURLToPath } from "node:url";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

// Merges { admin: true } into the user's existing claims and returns the uid.
export async function setAdminClaim(auth, email) {
  let user;
  try {
    user = await auth.getUserByEmail(email);
  } catch (e) {
    if (e.code === "auth/user-not-found") throw new Error("NO_SUCH_USER");
    throw e;
  }
  await auth.setCustomUserClaims(user.uid, { ...user.customClaims, admin: true });
  return user.uid;
}

async function main(email) {
  if (!email) throw new Error("Usage: node scripts/set-admin-claim.mjs <email>");
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (!emulator && !process.env.GOOGLE_APPLICATION_CREDENTIALS)
    throw new Error("Set GOOGLE_APPLICATION_CREDENTIALS (service account key path) or FIREBASE_AUTH_EMULATOR_HOST (emulator) first.");
  initializeApp(emulator ? { projectId: process.env.GCLOUD_PROJECT || "demo-novo" } : undefined);
  const auth = getAuth();
  const uid = await setAdminClaim(auth, email);
  if ((await auth.getUser(uid)).customClaims?.admin !== true) throw new Error("admin claim NOT set");
  console.log(`target: ${emulator ? "emulator" : "real project (service account key)"}`);
  console.log(`${email} (uid ${uid}): admin claim set`);
}

// Run the CLI only when this file is the entry script, not when a test imports it.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(e => {
    console.error(e.message === "NO_SUCH_USER" ? "No account with that email. Create it in the Firebase console first." : e.message);
    process.exit(1);
  });
}
