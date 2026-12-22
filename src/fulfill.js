// Two methods per order. deliveryMethod is what the customer ordered: the money (shipping, totals, item edits)
// is always worked out from it. fulfillMethod is how the shop really hands the order over, set by the owner;
// without it, the ordered one. Everything about handling and guidance asks fulfillMethodOf().
// Pure and shared by the server and both pages.
// "irvine" is the shop bringing the order; "irvine_pickup" is the customer's own choice to get it in Irvine
// (the place and time are told after the order; the shop may then switch it to "irvine").
export const METHODS = ["delivery", "irvine", "buena_park", "irvine_pickup"];
// Changeable once the payment is confirmed and nothing has been handed over.
export const CHANGEABLE = ["confirmed", "preparing"];

export const originalMethod = o => o?.deliveryMethod || "delivery";
export const fulfillMethodOf = o => o?.fulfillMethod || originalMethod(o);
export const methodChanged = o => fulfillMethodOf(o) !== originalMethod(o);
export const canChangeMethod = o => !!o && CHANGEABLE.includes(o.status);

// The methods this order can be handed over with: "irvine_pickup" only if the customer picked it.
export const methodsFor = o => METHODS.filter(m => m !== "irvine_pickup" || originalMethod(o) === m);

const NEEDS = { delivery: ["address", "city", "state", "zip"], irvine: ["address"], buena_park: [], irvine_pickup: ["address", "city", "state", "zip"] };
// The address fields this order lacks for the method. Going back to the ordered method is always possible.
export const missingFor = (order, method) => {
  if (method === originalMethod(order)) return [];
  const c = order?.customer || {};
  return (NEEDS[method] || []).filter(k => {
    const v = String(c[k] ?? "").trim();
    return k === "zip" ? !/^\d{5}$/.test(v) : !v;
  });
};
