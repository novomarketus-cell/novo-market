// The order links (tokens) this device remembers, newest first. Pure functions: the caller passes the store (persist.js getStore()).
// Only the secret token is kept here; what an order contains always comes from the server.
import { loadJSON, saveJSON, dropKey } from "./persist.js";

export const MY_ORDERS_KEY = "novo_my_orders";
export const MAX_MY_ORDERS = 50;

export const listMyOrders = store => {
  const raw = loadJSON(store, MY_ORDERS_KEY);
  return Array.isArray(raw) ? raw.filter(t => typeof t === "string" && t) : [];
};

// Returns the new list even when saving fails, so the screen can still use it this visit.
export const addMyOrder = (store, token) => {
  if (typeof token !== "string" || !token) return listMyOrders(store);
  const next = [token, ...listMyOrders(store).filter(t => t !== token)].slice(0, MAX_MY_ORDERS);
  saveJSON(store, MY_ORDERS_KEY, next);
  return next;
};

export const removeMyOrder = (store, token) => {
  const next = listMyOrders(store).filter(t => t !== token);
  saveJSON(store, MY_ORDERS_KEY, next);
  return next;
};

export const clearMyOrders = store => dropKey(store, MY_ORDERS_KEY);

// Asks the server about each remembered order, at most `limit` at a time. Resolves to [{ token, state, view }] in the order of the tokens;
// state is "ok", "notfound" (the server does not know the token) or "failed" (could not reach it). onItem hears each one as it arrives.
export const fetchMyOrders = async (tokens, fetchOne, { limit = 5, onItem } = {}) => {
  const out = new Array(tokens.length);
  let next = 0;
  const worker = async () => {
    while (next < tokens.length) {
      const i = next++;
      const token = tokens[i];
      let r;
      try { r = { token, state: "ok", view: (await fetchOne(token)).view }; }
      catch (e) { r = { token, state: e && e.code === "not_found" ? "notfound" : "failed", view: null }; }
      out[i] = r;
      if (onItem) onItem(r);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tokens.length) }, worker));
  return out;
};
