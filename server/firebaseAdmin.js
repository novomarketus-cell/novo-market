// One firebase-admin app for the server, set up on first use.
// - FIRESTORE_EMULATOR_HOST set: the local emulators, no credentials, project GCLOUD_PROJECT or demo-novo.
//   This wins over a key, so a local run never reaches the real project.
// - Otherwise FIREBASE_SERVICE_ACCOUNT: the service account JSON as one string.
// - Neither, or a key that cannot be read: Error("NOT_CONFIGURED"), which the HTTP adapter answers with 503.
// The key's content never goes into a log line or an error message.
import { createPrivateKey } from "node:crypto";
import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

const APP_NAME = "novo-server";
let app = null;
let db = null;

const notConfigured = why => {
  if (why) console.error("firebase-admin: " + why);
  return new Error("NOT_CONFIGURED");
};

const options = () => {
  if (process.env.FIRESTORE_EMULATOR_HOST) return { projectId: process.env.GCLOUD_PROJECT || "demo-novo" };
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw notConfigured();
  let account;
  try {
    account = JSON.parse(raw);
  } catch {
    throw notConfigured("FIREBASE_SERVICE_ACCOUNT is not valid JSON");
  }
  if (!account || typeof account !== "object" || typeof account.private_key !== "string" || typeof account.client_email !== "string" || typeof account.project_id !== "string")
    throw notConfigured("FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email or private_key");
  const privateKey = account.private_key.replace(/\\n/g, "\n");
  try {
    createPrivateKey(privateKey);
  } catch {
    throw notConfigured("FIREBASE_SERVICE_ACCOUNT private_key is not a readable key");
  }
  try {
    return { credential: cert({ projectId: account.project_id, clientEmail: account.client_email, privateKey }), projectId: account.project_id };
  } catch {
    throw notConfigured("FIREBASE_SERVICE_ACCOUNT was refused by firebase-admin");
  }
};

const getApp = () => {
  if (app) return app;
  app = getApps().find(a => a.name === APP_NAME) || initializeApp(options(), APP_NAME);
  return app;
};

export const getDb = () => {
  if (db) return db;
  const d = getFirestore(getApp());
  d.settings({ ignoreUndefinedProperties: true });
  db = d;
  return db;
};

export const getAdminAuth = () => getAuth(getApp());
