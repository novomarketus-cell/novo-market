// Fixed-window counters in Firestore: rateLimits/{sha256 hex of key} = { count, windowStart, expireAt }.
// The key (which may hold an IP or an email) is never stored, only its hash.
import { createHash } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";

export const HOUR = 3600000;
export const LIMITS = {
  orderPerIp: 10,     // creates per IP per hour
  orderPerEmail: 5,   // creates per email per hour
  promoPerIp: 30,     // promo lookups per IP per hour
};

const docId = key => createHash("sha256").update(String(key)).digest("hex");

// true = allowed (and counted), false = over the limit (not counted).
export const hitRate = (db, key, limit, windowMs, now) => {
  const ref = db.collection("rateLimits").doc(docId(key));
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const d = snap.exists ? snap.data() : null;
    if (!d || !(now - d.windowStart < windowMs)) {
      tx.set(ref, { count: 1, windowStart: now, expireAt: Timestamp.fromMillis(now + windowMs) });
      return true;
    }
    if (d.count >= limit) return false;
    tx.update(ref, { count: d.count + 1 });
    return true;
  });
};
