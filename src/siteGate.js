// Before launch the customer page is closed to everyone but the admin. The server alone knows whether the shop is
// open ({ open } from /api/order, action "site"); this decides what the page may show and reports it to onState:
//   checking  nothing known yet (also while the admin's sign-in is being restored): show no shop content
//   open      the shop, for everyone
//   preview   the shop is closed and this browser is signed in as the admin
//   closed    the "coming soon" screen
//   failed    the status could not be checked: "coming soon" with a retry
// Returns a function that stops watching.
import { adminGate } from "./adminGate.js";

export function watchSite({ fetchSite, subscribeAuth, getClaims, onState }) {
  let stopped = false, unsubscribe = null, turn = 0;
  const report = state => { if (!stopped) onState(state); };

  const onUser = async user => {
    const mine = ++turn;
    let claims = null;
    if (user) { try { claims = await getClaims(user); } catch { /* cannot tell: not an admin */ } }
    if (mine === turn) report(adminGate(user, claims) === "admin" ? "preview" : "closed");
  };

  report("checking");
  Promise.resolve().then(fetchSite).then(r => {
    if (stopped) return;
    if (typeof r?.open !== "boolean") report("failed");
    else if (r.open) report("open");
    else unsubscribe = subscribeAuth(onUser);
  }, () => report("failed"));

  return () => { stopped = true; if (unsubscribe) unsubscribe(); };
}
