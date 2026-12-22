// What the customer page shows before launch (src/siteGate.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { watchSite } from "../src/siteGate.js";

const tick = () => new Promise(r => setImmediate(r));

// A fake auth: emit(user) plays onAuthStateChanged.
const fakeAuth = () => {
  const a = { subscribed: 0, unsubscribed: 0, cb: null };
  a.subscribe = cb => { a.subscribed += 1; a.cb = cb; return () => { a.unsubscribed += 1; }; };
  a.emit = user => a.cb(user);
  return a;
};
const start = ({ fetchSite = async () => ({ open: false }), getClaims = async u => u.claims, auth = fakeAuth() } = {}) => {
  const states = [];
  const stop = watchSite({ fetchSite, subscribeAuth: auth.subscribe, getClaims, onState: s => states.push(s) });
  return { states, stop, auth };
};

test("an open site shows the shop without asking who is signed in", async () => {
  const { states, auth } = start({ fetchSite: async () => ({ open: true }) });
  assert.deepEqual(states, ["checking"]);
  await tick();
  assert.deepEqual(states, ["checking", "open"]);
  assert.equal(auth.subscribed, 0);
});

test("a closed site stays on checking until the sign-in is restored, then is closed for a visitor", async () => {
  const { states, auth } = start();
  await tick();
  assert.deepEqual(states, ["checking"]); // the admin's sign-in may still be coming back
  auth.emit(null);
  await tick();
  assert.deepEqual(states, ["checking", "closed"]);
});

test("a closed site is a preview for an admin, and closes again on sign-out", async () => {
  const { states, auth } = start();
  await tick();
  auth.emit({ claims: { admin: true } });
  await tick();
  assert.deepEqual(states, ["checking", "preview"]);
  auth.emit(null);
  await tick();
  assert.deepEqual(states, ["checking", "preview", "closed"]);
});

test("only the claim admin === true is an admin", async () => {
  for (const claims of [{}, { admin: "true" }, { admin: 1 }, null]) {
    const { states, auth } = start();
    await tick();
    auth.emit({ claims });
    await tick();
    assert.deepEqual(states, ["checking", "closed"], JSON.stringify(claims));
  }
});

test("claims that cannot be read leave the site closed", async () => {
  const { states, auth } = start({ getClaims: async () => { throw new Error("offline"); } });
  await tick();
  auth.emit({});
  await tick();
  assert.deepEqual(states, ["checking", "closed"]);
});

test("a slow claims answer never overrides a newer sign-out", async () => {
  let release;
  const { states, auth } = start({ getClaims: () => new Promise(r => { release = r; }) });
  await tick();
  auth.emit({});
  auth.emit(null);
  await tick();
  release({ admin: true });
  await tick();
  assert.deepEqual(states, ["checking", "closed"]);
});

test("a failed or unreadable status check is failed, never open", async () => {
  for (const fetchSite of [async () => { throw new Error("network"); }, async () => null, async () => ({}), async () => ({ open: "true" })]) {
    const { states, auth } = start({ fetchSite });
    await tick();
    assert.deepEqual(states, ["checking", "failed"]);
    assert.equal(auth.subscribed, 0);
  }
});

test("after stop nothing more is reported and the sign-in watch ends", async () => {
  const early = start({ fetchSite: async () => ({ open: true }) });
  early.stop();
  await tick();
  assert.deepEqual(early.states, ["checking"]);

  const late = start();
  await tick();
  late.stop();
  assert.equal(late.auth.unsubscribed, 1);
  late.auth.emit(null);
  await tick();
  assert.deepEqual(late.states, ["checking"]);
});
