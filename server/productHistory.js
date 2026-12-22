// Product change history: who changed which product information, when, from what to what, and taking it back.
// The admin page saves product information through /api/admin, and the product write and its record are one
// transaction. Records live in the server-only collection productChanges (closed to every browser by the rules'
// catch-all); nothing about the admin is ever written on the product itself, which anyone can read.
//
// Stock is not product information: it is never recorded here and never changed, except that an option which did
// not exist gets its first number (as typed on save, 0 when a removed option is brought back).
//
// A record id starts with (1e13 - time), so Firestore's default order by id is newest first. One product's records
// are read in that order (no composite index) and then sorted by their time.
import { randomBytes } from "node:crypto";
import { Timestamp, FieldValue } from "firebase-admin/firestore";
import { ALLERGENS } from "../src/productInfo.js";
import { safeId } from "./store.js";

const CHANGES = "productChanges";
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const MAX_PER_PRODUCT = 500; // how many of one product's records are read; by id order, so the newest ones
const MAX_NUMBER = 100000;

// ---------- the fields the product form may save ----------
// Each field: `empty` = the value the form shows for a document that does not have the field (so saving it is not
// a change), and `clean(value)` = the value to store, or BAD.

const BAD = Symbol("bad");
const plain = v => !!v && typeof v === "object" && !Array.isArray(v);
const inRange = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const isText = (v, max, min = 0) => typeof v === "string" && v.length <= max && v.trim().length >= min;

const text = (max, empty = "") => ({ empty, clean: v => (isText(v, max) ? v : BAD) });
const required = max => ({ clean: v => (isText(v, max, 1) ? v : BAD) });
const number = (empty = 0) => ({ empty, clean: v => (inRange(v, 0, MAX_NUMBER) ? v : BAD) });
const flag = empty => ({ empty, clean: v => (typeof v === "boolean" ? v : BAD) });
const list = (max, item) => ({
  empty: [],
  clean: v => {
    if (!Array.isArray(v) || v.length > max) return BAD;
    const out = v.map(item);
    return out.includes(BAD) ? BAD : out;
  },
});

// Keeps only the listed keys of one list entry. A missing optional key stays missing.
const entry = (v, keys) => {
  if (!plain(v)) return BAD;
  const out = {};
  for (const [key, ok, isRequired] of keys) {
    if (v[key] === undefined) { if (isRequired) return BAD; continue; }
    if (!ok(v[key])) return BAD;
    out[key] = v[key];
  }
  return out;
};

const tier = v => entry(v, [["qty", x => inRange(x, 1, MAX_NUMBER), true], ["price", x => inRange(x, 0, MAX_NUMBER) && x > 0, true]]);
const tag = v => entry(v, [["label", x => isText(x, 60, 1), true], ["color", x => isText(x, 30)], ["textColor", x => isText(x, 30)]]);
// Photos are uploaded to Storage by the browser; only their addresses are saved. data: URLs are refused.
const photo = v => entry(v, [
  ["type", x => x === "image" || x === "video", true],
  ["url", x => isText(x, 2000, 1) && !x.startsWith("data:"), true],
  ["alt", x => isText(x, 300)], ["poster", x => isText(x, 2000)],
  ["x", x => inRange(x, 0, 100)], ["y", x => inRange(x, 0, 100)], ["zoom", x => inRange(x, 1, 3)],
  ["fit", x => x === "cover" || x === "contain"],
]);
// An option's stock is checked in cleanOptions, only for an option that does not exist yet.
const option = v => {
  const out = entry(v, [["label", x => isText(x, 100, 1), true], ["price", x => inRange(x, 0, MAX_NUMBER) && x > 0, true], ["salePrice", x => inRange(x, 0, MAX_NUMBER)]]);
  return out === BAD || v.stock === undefined ? out : { ...out, stock: v.stock };
};

const FIELDS = {
  category: required(100), brand: text(100), nameKo: required(200), nameEn: required(200),
  price: number(), salePrice: number(), sale: flag(false), active: flag(true), archived: flag(false),
  image: text(500, "📦"), media: list(20, photo), tiered: list(20, tier), variants: list(50, option),
  mixMatch: flag(false), minQty: number(), packStep: number(),
  descKo: text(5000), descEn: text(5000), ingredientsKo: text(5000), ingredientsEn: text(5000),
  allergenNoteKo: text(500), allergenNoteEn: text(500), storageKo: text(500), storageEn: text(500),
  ageMonths: { empty: null, clean: v => (v === null || (Number.isInteger(v) && v >= 0 && v <= 36) ? v : BAD) },
  allergens: { empty: null, clean: v => (v === null || (Array.isArray(v) && v.every(k => ALLERGENS.some(a => a.key === k))) ? v : BAD) },
  tags: list(30, tag),
  relatedIds: list(8, id => (safeId(id) ? id : BAD)),
};

// ---------- comparing ----------

// Deep equality; a key holding undefined is the same as no key.
const same = (a, b) => {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!plain(a) || !plain(b)) return false;
  return Object.keys({ ...a, ...b }).every(k => same(a[k], b[k]));
};

// A field's value as history sees it: options without their stock.
const seen = (field, value) => (field === "variants" && Array.isArray(value)
  ? value.map(v => { if (!plain(v)) return v; const { stock, ...rest } = v; return rest; })
  : value);

// Does the product already hold this value?
const holds = (product, field, value) => (product[field] === undefined
  ? value === null || same(FIELDS[field].empty, seen(field, value))
  : same(seen(field, product[field]), seen(field, value)));

// Options to write: an option that exists keeps the stock it has now; a new one gets `fresh(option)`.
// Options are matched by label, in order when a label repeats.
const withStock = (options, current, fresh) => {
  const have = new Map();
  for (const v of Array.isArray(current) ? current : []) have.set(v.label, [...(have.get(v.label) || []), v]);
  return options.map(option => {
    const { stock, ...rest } = option;
    const old = have.get(option.label)?.shift();
    const kept = old ? old.stock : fresh(option);
    return kept === undefined ? rest : { ...rest, stock: kept };
  });
};

// ---------- planners ----------

const fail = (code, detail) => (detail === undefined ? { ok: false, code } : { ok: false, code, detail });
const badField = field => fail("bad_input", { field });

// Options must have different labels (stock is taken by label), and a new one needs a whole number of stock, 0 or more.
const optionsFit = (options, current) => {
  const labels = options.map(v => v.label);
  if (new Set(labels).size !== labels.length) return false;
  const known = new Set((Array.isArray(current) ? current : []).map(v => v.label));
  return options.every(v => known.has(v.label) || v.stock === undefined || (Number.isInteger(v.stock) && inRange(v.stock, 0, MAX_NUMBER)));
};

// (stored product, patch) -> what to write and what to record. Only fields that differ are checked and written, so
// an old odd value the form sends back unchanged does not block a save. `stock` in the patch is ignored.
// absent lists the fields the document did not have (recorded as before: null).
export const planSave = (product, patch) => {
  if (!plain(patch)) return badField("patch");
  const updates = {};
  const fields = {};
  const absent = [];
  for (const [field, value] of Object.entries(patch)) {
    if (field === "stock" || value === undefined) continue;
    if (!Object.hasOwn(FIELDS, field)) return badField(field);
    if (holds(product, field, value)) continue;
    const next = FIELDS[field].clean(value);
    if (next === BAD || (field === "variants" && !optionsFit(next, product.variants))) return badField(field);
    if (holds(product, field, next)) continue;
    if (product[field] === undefined) absent.push(field);
    fields[field] = { before: product[field] === undefined ? null : seen(field, product[field]), after: seen(field, next) };
    updates[field] = field === "variants" ? withStock(next, product.variants, v => v.stock ?? 0) : next;
  }
  return { ok: true, updates, fields, absent };
};

// (stored product, record) -> how to put the old values back. Only while every changed field still holds the
// record's new value. remove lists fields that did not exist before. fields/absent describe the take-back itself.
export const planRevert = (product, record) => {
  if (record.revertedAt) return fail("already_reverted");
  const names = Object.keys(record.fields);
  const moved = names.filter(f => !holds(product, f, record.fields[f].after));
  if (moved.length) return fail("changed_since", { fields: moved });
  const updates = {};
  const remove = [];
  const fields = {};
  const absent = [];
  for (const field of names) {
    const { before } = record.fields[field];
    if (product[field] === undefined) absent.push(field);
    fields[field] = { before: record.fields[field].after, after: before };
    if (record.absent?.includes(field)) remove.push(field);
    else updates[field] = field === "variants" && Array.isArray(before) ? withStock(before, product.variants, () => 0) : before;
  }
  return { ok: true, updates, remove, fields, absent };
};

// ---------- store ----------

const changeId = now => `${String(1e13 - now).padStart(13, "0")}-${randomBytes(8).toString("hex")}`;

const recordOf = (productId, fields, absent, by, now, revertOf = null) =>
  ({ productId, at: Timestamp.fromMillis(now), by, fields, absent, revertedAt: null, revertOf });

export const saveProduct = async (db, { productId, patch } = {}, now, by) => {
  if (!safeId(productId)) return fail("not_found");
  return db.runTransaction(async tx => {
    const ref = db.doc(`products/${productId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not_found");
    const plan = planSave(snap.data(), patch);
    if (!plan.ok) return plan;
    if (!Object.keys(plan.fields).length) return { ok: true, changeId: null };
    const change = db.collection(CHANGES).doc(changeId(now));
    tx.update(ref, plan.updates);
    tx.set(change, recordOf(productId, plan.fields, plan.absent, by, now));
    return { ok: true, changeId: change.id };
  });
};

const millis = t => (t && typeof t.toMillis === "function" ? t.toMillis() : null);

export const listProductChanges = async (db, { productId, limit } = {}) => {
  if (productId != null && !safeId(productId)) return badField("productId");
  if (limit != null && (!Number.isInteger(limit) || limit < 1)) return badField("limit");
  const count = Math.min(limit ?? DEFAULT_LIMIT, MAX_LIMIT);
  const all = db.collection(CHANGES);
  // where + orderBy("at") would need a composite index, so one product's records are sorted here instead.
  const query = productId == null ? all.orderBy("at", "desc").limit(count) : all.where("productId", "==", productId).limit(MAX_PER_PRODUCT);
  const snap = await query.get();
  const changes = snap.docs.map(d => {
    const c = d.data();
    return { id: d.id, productId: c.productId, at: millis(c.at), by: c.by, fields: c.fields, revertedAt: millis(c.revertedAt), revertOf: c.revertOf ?? null };
  }).sort((a, b) => b.at - a.at).slice(0, count);
  return { ok: true, changes };
};

// Takes one change back: the product, a new record of the take-back and the mark on the old record, together.
export const revertProductChange = async (db, id, now, by) => {
  if (!safeId(id)) return fail("not_found");
  return db.runTransaction(async tx => {
    const oldRef = db.doc(`${CHANGES}/${id}`);
    const old = await tx.get(oldRef);
    if (!old.exists) return fail("not_found");
    const { productId } = old.data();
    const ref = db.doc(`products/${productId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not_found");
    const plan = planRevert(snap.data(), old.data());
    if (!plan.ok) return plan;
    const removed = Object.fromEntries(plan.remove.map(f => [f, FieldValue.delete()]));
    tx.update(ref, { ...plan.updates, ...removed });
    tx.set(db.collection(CHANGES).doc(changeId(now)), recordOf(productId, plan.fields, plan.absent, by, now, id));
    tx.update(oldRef, { revertedAt: Timestamp.fromMillis(now) });
    return { ok: true };
  });
};
