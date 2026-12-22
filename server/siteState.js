// Is the shop open to customers? The answer lives in settings/site { open }, which no browser can read or
// write (firestore.rules refuses it; only the server, through firebase-admin, does). Closed is the default:
// no document, or anything but open === true, means closed.
const ref = db => db.doc("settings/site");

// Throws when the database cannot be read (the admin screen shows that as an error, not as "closed").
export const readSiteOpen = async db => {
  const snap = await ref(db).get();
  return snap.exists && snap.data().open === true;
};

// For customer requests: a state that cannot be read counts as closed.
export const isSiteOpen = async db => {
  try {
    return await readSiteOpen(db);
  } catch (e) {
    console.error("site state read failed:", (e && (e.code || e.name)) || typeof e);
    return false;
  }
};

export const setSiteOpen = (db, open, now) => ref(db).set({ open: open === true, updatedAt: new Date(now) }, { merge: true });
