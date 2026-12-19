// Stock planner: turns order items to take and to give back into product writes. Pure.
//
// planStock(productsById, take, give = []) -> { ok: true, writes, deltas } | { ok: false, issues }
// - The net change per product and flavor is give − take. An item with `variant` changes that entry of the
//   product's `variants`; one without changes the product's `stock`. Missing stock counts as 0.
// - writes[productId] holds only the changed fields ({ stock }, { variants } or both), one entry per product
//   with every change to it merged, so two flavors of one product never overwrite each other.
// - deltas: [{ id, variant|null, delta }] for every change written (negative = taken, positive = given back).
// - A net take from a missing product or flavor, or of more than is there, is an issue
//   { id, variant, name, available, wanted }; any issue means ok: false and nothing is written.
// - A net give to a missing product or flavor is skipped.
// - A line to take that is not an object, or whose qty is not an integer of 1 or more, is an issue
//   { id, variant, reason: "bad_qty", wanted } and nothing is written. A line to give back that is that
//   malformed is skipped.

const num = x => Number(x) || 0;
const isLine = it => !!it && typeof it === "object" && Number.isInteger(it.qty) && it.qty >= 1;

export const planStock = (productsById, take, give = []) => {
  const net = new Map();
  const add = (item, sign) => {
    const variant = item.variant || null;
    const key = JSON.stringify([item.id, variant]);
    if (!net.has(key)) net.set(key, { id: item.id, variant, name: item.name, delta: 0 });
    const e = net.get(key);
    if (e.name === undefined && item.name !== undefined) e.name = item.name;
    e.delta += sign * num(item.qty);
  };
  const badTake = take.filter(it => !isLine(it)).map(it => ({
    id: it?.id, variant: (it && typeof it === "object" && it.variant) || null, reason: "bad_qty", wanted: it?.qty,
  }));
  if (badTake.length) return { ok: false, issues: badTake };
  for (const it of take) add(it, -1);
  for (const it of give) if (isLine(it)) add(it, +1);

  const issues = [];
  const deltas = [];
  const next = {}; // productId -> { stock?, variants? }
  for (const e of net.values()) {
    if (e.delta === 0) continue;
    const p = Object.prototype.hasOwnProperty.call(productsById, e.id) ? productsById[e.id] : undefined;
    const vIndex = p && e.variant && Array.isArray(p.variants) ? p.variants.findIndex(v => v.label === e.variant) : -1;
    const exists = p && (e.variant ? vIndex >= 0 : true);
    if (!exists) {
      if (e.delta < 0) issues.push({ id: e.id, variant: e.variant, name: e.name, available: 0, wanted: -e.delta });
      continue;
    }
    const w = next[e.id] || (next[e.id] = {});
    if (e.variant) {
      if (!w.variants) w.variants = p.variants.map(v => ({ ...v }));
      const available = num(w.variants[vIndex].stock);
      if (e.delta < 0 && available < -e.delta) { issues.push({ id: e.id, variant: e.variant, name: e.name, available, wanted: -e.delta }); continue; }
      w.variants[vIndex].stock = available + e.delta;
    } else {
      const available = num(p.stock);
      if (e.delta < 0 && available < -e.delta) { issues.push({ id: e.id, variant: null, name: e.name, available, wanted: -e.delta }); continue; }
      w.stock = available + e.delta;
    }
    deltas.push({ id: e.id, variant: e.variant, delta: e.delta });
  }
  if (issues.length) return { ok: false, issues };

  const writes = {};
  for (const [id, w] of Object.entries(next)) if (Object.keys(w).length) writes[id] = w;
  return { ok: true, writes, deltas };
};
