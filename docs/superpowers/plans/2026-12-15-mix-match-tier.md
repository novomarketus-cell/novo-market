# 아이국수 Mix & Match Tier Pricing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a product's quantity tiers count all of its flavors together (아이국수 first), and make the cart, checkout summary, saved order and order edits all charge the same amount.

**Architecture:** Move the two existing price helpers into a new pure module `src/pricing.js` and add line-level helpers on top of them. Every screen that prices a cart or order line calls `lineUnitPrice(product, line, lines)`, which sums quantities across flavors only when `product.mixMatch` is true. A product-level `mixMatch` boolean, edited by an admin checkbox, turns the rule on.

**Tech Stack:** React 18 + Vite 6, Firebase 11 (Firestore), inline styles. Tests run on Node's built-in `node:test` (no new dependency).

**Spec:** `docs/superpowers/specs/2026-12-15-mix-match-tier-design.md`

## Global Constraints

- No new npm packages. Tests use `node:test` and `node:assert/strict` only.
- Prices go through `basePrice()` / `tieredPrice()` (CLAUDE.md §3). Their bodies move to `src/pricing.js` unchanged.
- Do not change the payment or stock-deduction flow (`handleSubmitOrder` stays `pending_payment`, stock still deducts in `handlePaid`).
- Inline styles with the existing theme constants (`C`, `B`, `LBL`, …). New customer-facing text goes in `T.en` and `T.ko`.
- Line money math keeps the existing rounding: `Math.round(unit * 100) * qty / 100`.
- 아이국수 target data: `mixMatch: true`, `tiered: [{qty:3,price:8},{qty:5,price:7.6},{qty:6,price:7.5}]`.
- Never push to `origin main` and never write live Firestore without the user's explicit yes.

## Review Focus

- A flavor removed so the total drops below a tier: the remaining flavors go back up in price (1+1 → $17). Test in Task 1.
- Order-shaped lines (`id` = product id, `variant`, no `productId`) price the same as cart lines. Test in Task 1.
- A variant product without `mixMatch` (당근구마/비트구마) keeps per-flavor tiers: 5+5 must not get the 10+ price. Test in Task 1.
- A cart line whose variant label no longer exists (renamed, trailing space) falls back to the product price instead of crashing. Test in Task 1.
- Pressing a tier button before picking a flavor: a toast, and the cart is unchanged. Browser check in Task 5.

---

### Task 1: Pure pricing module

**Files:**
- Create: `src/pricing.js`
- Create: `tests/pricing.test.js`
- Modify: `package.json` (add `"test": "node --test tests/*.test.js"`)
- Modify: `CLAUDE.md` §3 (helpers now live in `src/pricing.js`; line prices go through `lineUnitPrice`)

**Interfaces:**
- Produces (all named exports of `src/pricing.js`):
  - `basePrice(p) -> number`, `tieredPrice(p, qty) -> number`: moved verbatim from `src/novo-market-v2.jsx:47-56`.
  - `unitPriceAt(product, variantLabel?, qty) -> number`: if `variantLabel` matches `product.variants[].label`, price a copy of the product with `price: Number(v.price)` and `salePrice: Number(v.salePrice || v.price)` (same as `addToCart`). Otherwise use the product as is. Return `Math.min(basePrice(pp), tieredPrice(pp, qty))`.
  - `tierQty(product, line, lines) -> number`: when `product.mixMatch`, the sum of `qty` over `lines` whose `(l.productId || l.id) === (line.productId || line.id)`; otherwise `line.qty`.
  - `lineUnitPrice(product, line, lines) -> number`: `unitPriceAt(product, line.variant, tierQty(product, line, lines))`.
  - `selectedTierQty(product, lines, selLabel?) -> number`: the quantity the detail page uses to highlight a tier. With `mixMatch`, it is the product's total over all flavors. For a variant product, it is the qty of the line with `variant === selLabel` (0 if none). Otherwise it is the product line's qty (0 if none). Product lines are matched with `(l.productId || l.id) === product.id`.
  - `fillQty(product, lines, selLabel, tierQ) -> number`: with `mixMatch`, `Math.max(1, tierQ - otherFlavorsQty)`, where the other flavors are the product's lines whose `variant !== selLabel`. Otherwise `tierQ`.

- [ ] **Step 1: Write the failing tests** in `tests/pricing.test.js`. Build the fixtures from the live data:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { basePrice, tieredPrice, unitPriceAt, lineUnitPrice, selectedTierQty, fillQty } from "../src/pricing.js";

const noodle = { id: "pN", price: 8.5, sale: false, salePrice: 0, mixMatch: true,
  tiered: [{ qty: 3, price: 8 }, { qty: 5, price: 7.6 }, { qty: 6, price: 7.5 }],
  variants: [{ label: "일반맛", price: 8.5, stock: 20 }, { label: "시금치맛", price: 8.5, stock: 20 }, { label: "단호박맛", price: 8.5, stock: 20 }] };
const goguma = { id: "pG", price: 10, tiered: [{ qty: 5, price: 4 }, { qty: 10, price: 3.62 }],
  variants: [{ label: "비트구마 ", price: 4, stock: 9 }, { label: "당근구마", price: 4, stock: 9 }] };
const plain = { id: "pP", price: 15, tiered: [{ qty: 3, price: 13.5 }] };
const cl = (p, variant, qty) => ({ id: variant ? `${p.id}__${variant}` : p.id, productId: p.id, ...(variant ? { variant } : {}), qty });
const ol = (p, variant, qty) => ({ id: p.id, ...(variant ? { variant } : {}), qty });
const sum = (product, lines) => lines.reduce((s, l) => s + Math.round(lineUnitPrice(product, l, lines) * 100) * l.qty / 100, 0);
```

Tests and their assertions:
- `mix 2+1 noodles cost $8 each`: lines `[cl(noodle,"일반맛",2), cl(noodle,"시금치맛",1)]`. Each line's `lineUnitPrice` is `8`, and `sum` is `24`.
- `noodle totals by box count`: these splits give these sums: `[1]→8.5`, `[1,1]→17`, `[2,1]→24`, `[2,1,1]→32`, `[2,2,1]→38`, `[2,2,2]→45`, `[5]→38`, `[6]→45`. Each split is spread over the three flavors in order.
- `dropping below a tier raises the price back`: `[cl(noodle,"일반맛",1), cl(noodle,"시금치맛",1)]` sums to `17`.
- `order-shaped lines price the same`: `[ol(noodle,"일반맛",2), ol(noodle,"시금치맛",1)]` sums to `24`.
- `other products do not count toward the noodle tier`: `lines = [cl(noodle,"일반맛",2), cl(plain,null,3)]`. `lineUnitPrice(noodle, lines[0], lines)` is `8.5`, and `lineUnitPrice(plain, lines[1], lines)` is `13.5`.
- `non-mixMatch variants keep per-flavor tiers`: `[cl(goguma,"당근구마",5), cl(goguma,"비트구마 ",5)]` gives each line `4`. `[cl(goguma,"당근구마",10)]` gives `3.62`.
- `unknown variant label falls back to product price`: `lineUnitPrice(goguma, cl(goguma,"없는맛",1), [...])` is `10`.
- `sale price below the tier wins`: `unitPriceAt({ price: 10, sale: true, salePrice: 7, tiered: [{ qty: 3, price: 8 }] }, undefined, 3)` is `7`.
- `moved helpers behave as before`: `basePrice(plain)` is `15`, `tieredPrice(plain, 2)` is `15`, and `tieredPrice(plain, 3)` is `13.5`.
- `selectedTierQty`:
  - noodle `[일반맛 2, 시금치맛 1]` with sel `"단호박맛"` → `3`;
  - goguma `[당근구마 4]` with sel `"당근구마"` → `4`, with sel `"비트구마 "` → `0`;
  - plain `[cl(plain,null,2)]` → `2`, and `[]` → `0`.
- `fillQty`:
  - noodle `[일반맛 2]`, sel 시금치맛: tier 3 → `1`, tier 5 → `3`;
  - noodle `[일반맛 4]`, sel 시금치맛, tier 3 → `1`;
  - noodle `[일반맛 2, 시금치맛 1]`, sel 시금치맛, tier 5 → `3`;
  - goguma, tier 5 → `5`;
  - plain, tier 3 → `3`.

- [ ] **Step 2: Run `npm test`.** Expected: it fails because `src/pricing.js` cannot be found.
- [ ] **Step 3: Create `src/pricing.js`** with the interfaces above. Delete `basePrice` and `tieredPrice` from `src/novo-market-v2.jsx` and import them, together with the new helpers, from `./pricing.js`.
- [ ] **Step 4: Run `npm test` and `npm run build`.** Expected: all tests pass, and the build succeeds.
- [ ] **Step 5: Commit** `src/pricing.js tests/pricing.test.js package.json CLAUDE.md src/novo-market-v2.jsx` with the message "Move price helpers to pricing.js and add mix-and-match line pricing".

### Task 2: Cart, checkout summary and saved order use one line price

**Files:** Modify `src/novo-market-v2.jsx` (`subtotal` ~L331, cart lines ~L783, checkout summary ~L819, `handleSubmitOrder` ~L403-417).

**Interfaces:**
- Consumes: `lineUnitPrice` and `unitPriceAt` from Task 1.
- Produces: in-component helpers in `NovoMarket`:
  - `prodOf(item)` returns `products.find(p => p.id === (item.productId || item.id)) || item`;
  - `unitOf(item, lines = cart)` returns `lineUnitPrice(prodOf(item), item, lines)`.

- [ ] **Step 1: Make `subtotal` use `unitOf`.** Change its dependency array to `[cart, products]`.
- [ ] **Step 2: Update the cart lines.**
  - `tp2 = unitOf(item)`;
  - `bp2 = unitPriceAt(prodOf(item), item.variant, 1)`;
  - `isTiered = tp2 < bp2` stays as it is.
- [ ] **Step 3: Make the checkout summary line use `unitOf(item)`.**
- [ ] **Step 4: Fix `handleSubmitOrder`.** Replace its variant `if/else` with `verifiedPrice = lineUnitPrice(dbProduct, item, cart)`. Every other field of the saved item stays as it is.
- [ ] **Step 5: Run `npm test && npm run build`.** Expected: both pass.
- [ ] **Step 6: Commit** with the message "Price cart, checkout and saved order with lineUnitPrice".

### Task 3: Order edit and add-to-order use the same price; keep the flavor

**Files:** Modify `src/novo-market-v2.jsx` (`EditOrderPanel` ~L224-236, `handleUpdateOrder` ~L500-515, `handleAddToOrder` ~L518-530).

**Interfaces:** Consumes `lineUnitPrice` from Task 1.

- [ ] **Step 1: Update `EditOrderPanel`.** `editSub` and each line's `tp` use `pd ? lineUnitPrice(pd, it, editItems) : it.price`.
- [ ] **Step 2: Update `handleUpdateOrder`.**
  - Price: `pd ? lineUnitPrice(pd, it, newItems) : it.price`.
  - Each saved item keeps `...(it.variant ? { variant: it.variant } : {})`. Today the flavor is dropped from edited orders.
  - Leave the stock mapping passed to `adjustStockForOrderEdit` unchanged. It drops `variant`, so a paid order's edit moves product-level stock instead of the flavor's. That is stock logic (CLAUDE.md §3), so it is reported to the user, not fixed here.
- [ ] **Step 3: Update `handleAddToOrder`.** The `newItems` price is `pd ? lineUnitPrice(pd, it, existingItems) : it.price`.
- [ ] **Step 4: Run `npm test && npm run build`.** Expected: both pass.
- [ ] **Step 5: Commit** with the message "Use lineUnitPrice in order edits and keep the variant on edited items".

### Task 4: Detail-page tier box knows about flavors

**Files:** Modify `src/novo-market-v2.jsx` (`T.en` ~L84, `T.ko` ~L133, `addToCart` L327, detail page ~L670 and ~L687-706).

**Interfaces:**
- Consumes: `selectedTierQty`, `fillQty`, `unitPriceAt` from Task 1.
- Produces: `cartItemOf(p, variant, qty)` inside `NovoMarket`. It builds the cart item exactly as `addToCart` does today, and `addToCart` now calls it.

- [ ] **Step 1: Add the T keys.**
  - `T.en`: `mixOk:"Mix & match flavors"`, `pickOpt:"Please select an option first"`.
  - `T.ko`: `mixOk:"맛 섞어도 할인 적용"`, `pickOpt:"옵션을 먼저 선택해주세요"`.
- [ ] **Step 2: Replace `ic` / `tp` at ~L670.**
  - `tq = selectedTierQty(p, cart, selVariant?.label)`;
  - `tp = tq > 0 ? unitPriceAt(p, selVariant?.label, tq) : bp`.
  - The tier highlight compares `tq` where it compared `ic.qty`; the first button is active when `tq < Number(p.tiered[0].qty)`. The "✓ 현재 적용가" row shows when `tq > 0`.
- [ ] **Step 3: Rewrite `setQtyToTier(q)`.**
  - A variant product with no flavor selected gets a toast of `t.pickOpt`, and the function returns.
  - Otherwise the cart key is `${p.id}__${label}` for a variant product, or `p.id`.
  - The available stock is the variant's stock (falling back to the product's stock) or the product's stock. When it is ≤ 0, show the existing sold-out toast.
  - The quantity is `fillQty(p, cart, label, q)`, capped to the stock and at least 1. Set that line to this quantity, or add it with `cartItemOf`. The toast stays as it is.
- [ ] **Step 4: Show the mix label.** When `p.mixMatch`, add a small pill with `t.mixOk` next to `📦 {t.bulk}`, styled with `C.acc` / `C.priL`.
- [ ] **Step 5: Run `npm test && npm run build`.** Expected: both pass.
- [ ] **Step 6: Commit** with the message "Make the detail-page tier box flavor-aware and label mix-and-match".

### Task 5: Admin checkbox, then local check

**Files:** Modify `src/novo-admin-dashboard.jsx` (L89 `data`, L143-147 tier section).

- [ ] **Step 1: Add the admin checkbox.** Under "+ 수량 구간 추가", add a checkbox in the style of the 세일 checkbox at L140, labeled `옵션(맛) 섞어도 수량 합산`, bound to `pf.mixMatch`. Add `mixMatch: !!pf.mixMatch` to `data`.
- [ ] **Step 2: Run `npm test && npm run build`.** Expected: both pass.
- [ ] **Step 3: Check it in the dev server** (in-app browser, reading live data; **never submit an order**).
  - 아이국수 detail page: a tier button before choosing a flavor gives the toast, and the cart stays empty.
  - Choose 일반맛 and press 3+: the cart has 일반맛 ×3 at $8.00, and the subtotal and checkout summary show $24.00.
  - 당근구마 ×5: $4.00 each.
  - The admin product form shows the checkbox.
- [ ] **Step 4: Commit** with the message "Add mix-and-match checkbox to the admin product form".

### Task 6: Deploy and set 아이국수 data (only after the user's yes)

- [ ] **Step 1: Push.** `gh auth switch --user novomarketus-cell`, then `git push origin main`, then `gh auth switch --user tintcrew`. Wait for the Vercel deployment to reach READY, and check that the live bundle matches the local build.
- [ ] **Step 2: Update 아이국수 (`p1775157095078`) over Firestore REST.**
  - Set `mixMatch` and `tiered` with `updateMask` and a `currentDocument.updateTime` precondition, using the same token method as the scratchpad `set-desc.cjs`.
  - Read it back without auth to check.
- [ ] **Step 3: Check on www.novomarket.us (cart only, no order).**
  - 일반맛 2 + 시금치맛 1 = $24.00.
  - Adding 단호박맛 1 makes it $32.00.
  - 2+2+1 = $38.00.
