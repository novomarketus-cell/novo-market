// Fixed-window counters in Firestore: rateLimits/{sha256 hex of key} = { count, windowStart, expireAt }.
// The key (which may hold an IP or an email) is never stored, only its hash.
import { createHash } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";

export const HOUR = 3600000;
export const LIMITS = {
  orderPerIp: 10,     // creates per IP per hour
  orderPerEmail: 5,   // successful creates per email per hour
  promoPerIp: 30,     // promo lookups per IP per hour
  noticePerDay: 80,   // customer notice mails per 24 hours, all orders together (the free Resend plan allows 100 a day)
  testMailPerDay: 5,  // test mails to the shop's own address per 24 hours
  mailPerDay: 95,     // every mail together (notices, automatic, test) per 24 hours
  orderMailPerDay: 60, // automatic order mails: a stranger can cause them, so receipts and shipping mails keep room
  orderMailPerTo: 3,  // automatic order mails to one address per 24 hours
};

export const ALL_MAIL_KEY = "mail:all:day"; // one counter for every mail the shop sends

const docId = key => createHash("sha256").update(String(key)).digest("hex");

// Inside a transaction: reads the counter (before any write) and says whether one more is allowed.
// commit() counts it; call it only when the thing being limited actually happened.
export const rateInTx = async (tx, db, key, limit, windowMs, now) => {
  const ref = db.collection("rateLimits").doc(docId(key));
  const snap = await tx.get(ref);
  const d = snap.exists ? snap.data() : null;
  const fresh = !d || !(now - d.windowStart < windowMs);
  return {
    allowed: fresh || d.count < limit,
    commit: () => (fresh
      ? tx.set(ref, { count: 1, windowStart: now, expireAt: Timestamp.fromMillis(now + windowMs) })
      : tx.update(ref, { count: d.count + 1 })),
  };
};

// Several counters at once, inside a transaction: all of them must have room, and only then is each counted by commit().
// limits: [[key, limit]], sharing one window.
export const ratesInTx = async (tx, db, limits, windowMs, now) => {
  const all = [];
  for (const [key, limit] of limits) all.push(await rateInTx(tx, db, key, limit, windowMs, now));
  return { allowed: all.every(r => r.allowed), commit: () => all.forEach(r => r.commit()) };
};

export const hitRates = (db, limits, windowMs, now) => db.runTransaction(async tx => {
  const r = await ratesInTx(tx, db, limits, windowMs, now);
  if (r.allowed) r.commit();
  return r.allowed;
});

// Counts every call: true = allowed (and counted), false = over the limit (not counted).
export const hitRate = (db, key, limit, windowMs, now) => db.runTransaction(async tx => {
  const r = await rateInTx(tx, db, key, limit, windowMs, now);
  if (r.allowed) r.commit();
  return r.allowed;
});
