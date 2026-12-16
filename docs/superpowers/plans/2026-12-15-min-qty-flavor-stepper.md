# 아이국수 Min Qty + Flavor Stepper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enforce a per-product minimum quantity (아이국수: 2, flavors combined). Show mix-and-match products as a box-count price row plus per-flavor −/+ steppers bound to the cart. Move the add button above the description for every product.

**Architecture:** Pure helpers do the work:
- `bundlePrices` in `src/pricing.js`;
- `productQty`, `minShortfall`, `withLineQty` in a new `src/cart.js`.

The customer page only calls them. The cart stays the single source of truth: steppers write to it directly.

**Tech Stack:** React 18 + Vite, inline styles, Node `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-15-min-qty-flavor-stepper-design.md`

## Global Constraints

- No new npm packages. Inline styles with theme constants `C`, `B`. Customer text goes in `T.en` and `T.ko`, with the unit `t.ea` ("개" / "ea").
- Do not change payment or stock flow. Prices go through `basePrice` / `tieredPrice` / `lineUnitPrice`.
- Money rounding stays `Math.round(unit * 100) * qty / 100`.
- 아이국수 data after deploy: add `minQty: 2`; `tiered` and `mixMatch` stay as they are.
- No push to `origin main` and no live Firestore write without the user's yes.

## Review Focus

- A cart with 아이국수 at 1 plus other products: checkout is blocked, and the note names 아이국수 only. Tested via `minShortfall` in Task 1, browser in Task 4.
- A stepper taken to 0 removes the line, and the cart no longer shows that flavor. `withLineQty` test in Task 1.
- Stepper + at a flavor's stock stops there; a sold-out flavor shows "품절". Browser in Task 4.
- An order edited down to 1 아이국수 is refused. Guard in Task 2.
- A product without `minQty`, or not in the cart, is never blocked. `minShortfall` tests in Task 1.

---

### Task 1: Pure helpers

**Files:** Create `src/cart.js` and `tests/cart.test.js`. Modify `src/pricing.js` and `tests/pricing.test.js`.

**Interfaces (produces):**
- `src/cart.js`:
  - `productQty(productId, lines) -> number`: sum of `qty` over lines whose `(l.productId || l.id) === productId`.
  - `minShortfall(product, lines) -> number`: let `q = productQty(product.id, lines)` and `min = Number(product.minQty) || 0`. Returns `min - q` when `0 < q < min`, else `0`.
  - `withLineQty(lines, key, qty, make) -> lines`: new array. When `qty <= 0`, the line with `id === key` is removed. When that line exists, its `qty` is set. Otherwise `make(qty)` is appended.
- `src/pricing.js`:
  - `bundlePrices(product) -> Array<{qty,total}|{qty,plus:true,unit}>`. Empty when there are no tiers. Otherwise, for `n` from `Math.max(Number(product.minQty)||1, 1)` to `lastTierQty - 1`, it returns `{ qty: n, total: Math.round(unitPriceAt(product, undefined, n) * 100) * n / 100 }`, then `{ qty: lastTierQty, plus: true, unit: unitPriceAt(product, undefined, lastTierQty) }`. `lastTierQty` is the largest tier qty.

- [ ] **Step 1: Write the tests.**
  - `tests/cart.test.js`:
    - `productQty` sums cart lines (`productId`) and order lines (`id`), ignoring other products.
    - `minShortfall`:
      - `{id:"pN",minQty:2}` with 1 box → `1`;
      - with 2 boxes across two flavors → `0`;
      - not in the cart → `0`;
      - with no `minQty` → `0`.
    - `withLineQty`:
      - adds a missing key via `make`;
      - sets qty on an existing key;
      - removes the key at `0`;
      - leaves other lines untouched.
  - `tests/pricing.test.js`:
    - `bundlePrices({...noodle, minQty: 2})` deep-equals `[{qty:2,total:17},{qty:3,total:24},{qty:4,total:32},{qty:5,total:38},{qty:6,plus:true,unit:7.5}]`;
    - `bundlePrices(plain)` (tiers `[3→13.5]`, no minQty) equals `[{qty:1,total:15},{qty:2,total:30},{qty:3,plus:true,unit:13.5}]`;
    - `bundlePrices({price:5})` equals `[]`.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL (missing module and exports).
- [ ] **Step 3: Implement the helpers.**
- [ ] **Step 4: Run `npm test` and `npm run build`.** Expected: all pass.
- [ ] **Step 5: Commit** with the message "Add min-quantity, cart-line and bundle-price helpers".

### Task 2: Minimum quantity in cart, checkout and order edit

**Files:** Modify `src/novo-market-v2.jsx` (T dicts, cart page ~L778-808, `handleSubmitOrder`, `handleUpdateOrder`).

**Interfaces:** Consumes `minShortfall` and `productQty` (Task 1).

- [ ] **Step 1: Add the T keys.**
  - `minNote:(min, short) =>`:
    - ko: `` `최소 ${min}개부터 주문할 수 있어요 (맛 섞어도 OK) · ${short}개 더 담아주세요` ``
    - en: `` `Minimum ${min} (flavors can be mixed) · add ${short} more` ``
  - `minBlock:(name, min) =>`:
    - ko: `` `${name}: 최소 ${min}개부터 주문할 수 있어요` ``
    - en: `` `${name}: minimum order is ${min}` ``
- [ ] **Step 2: Update the cart page.** Compute `shortProducts` from the distinct products in `cart` with `minShortfall > 0`, using `prodOf`. Under the first cart line of each such product, show `t.minNote(min, short)` in `C.danger`. The "주문하기" button is disabled (grey `#CCC`) while `shortProducts.length > 0`, and pressing it toasts `t.minBlock(...)` for the first such product.
- [ ] **Step 3: Guard `handleSubmitOrder`.** Before `setIsSubmitting(true)`, use `minShortfall` against DB products to toast `t.minBlock` and return.
- [ ] **Step 4: Guard `handleUpdateOrder`.** Use the same check on `newItems`, against `products`, before any stock adjustment.
- [ ] **Step 5: Run `npm test && npm run build`.** Expected: pass. Then commit with the message "Enforce product minimum quantity in cart, checkout and order edits".

### Task 3: Detail page: steppers for mix-and-match, add button above the description

**Files:** Modify `src/novo-market-v2.jsx` (T dicts, detail page ~L663-716, shop card tag ~L767). Modify `src/novo-admin-dashboard.jsx` (`minQty` input and save).

**Interfaces:** Consumes `bundlePrices`, `withLineQty`, `productQty`, `minShortfall` (Task 1), and the existing `cartItemOf` and `lineUnitPrice`.

- [ ] **Step 1: Add the T keys.**
  - ko: `bundleTitle:"개수별 가격"`, `pickFlavors:"맛별 수량 · 섞어서 담을 수 있어요"`, `inCart:"장바구니"`, `viewCart:"장바구니 보기"`, `` cardFrom:(n,p)=>`${n}개 ${p}부터` ``.
  - en: `bundleTitle:"Price by quantity"`, `pickFlavors:"Choose flavors · mix & match"`, `inCart:"In cart"`, `viewCart:"View cart"`, `` cardFrom:(n,p)=>`${n} for ${p}` ``.
- [ ] **Step 2: Move the add block.** The add-to-cart block and the "N개 남음" line move above the description `renderDesc` div, for all products.
- [ ] **Step 3: Branch on mix-and-match.** Let `const mix = p.mixMatch && p.variants?.length > 0`. When `mix` is true, skip the options block, the price block, the old tier box and the add block, and render the following:
  - A chip row from `bundlePrices(p)`. A chip is active when `productQty(p.id, cart) === b.qty`, or for the `plus` chip when it is `>= b.qty`. The label is `` `${qty}${t.ea}` `` (or `` `${qty}${t.ea}~` ``) over `fmt(total)` (or `` `${fmt(unit)}/${t.ea}` ``). Put the `🔀 {t.mixOk}` pill in the header.
  - One row per flavor: the label, then either "품절"/"Sold out" when `(v.stock ?? 0) <= 0`, or a − qty + stepper. The steppers call `setCart(prev => withLineQty(prev, `${p.id}__${v.label}`, next, q => cartItemOf(p, v, q)))`, where `next` is clamped to `[0, v.stock]`.
  - A summary `🛒 {t.inCart}: {total}{t.ea} · {fmt(sum)}`, where `sum` adds this product's lines with `unitOf`.
  - `t.minNote` when `minShortfall > 0`.
  - A `{t.viewCart} →` button that does `setPage("cart"); resetAll();`, shown when the total is `> 0`.
- [ ] **Step 4: Update the shop card tag.** For a mix product, it shows `📦 {t.cardFrom(b0.qty, fmt(b0.total))}`, where `b0 = bundlePrices(p)[0]`. Others keep `📦 {tier0.qty}+ {price}`.
- [ ] **Step 5: Add the admin input.** Add a number input "최소 구매 수량 (0 = 제한 없음)" under the tier section, and save it as `minQty: Number(pf.minQty) || 0`.
- [ ] **Step 6: Run `npm test && npm run build`.** Expected: pass. Then commit with the message "Add flavor steppers for mix-and-match products and move add button above description".

### Task 4: Local check, review, deploy (deploy only after the user's yes)

- [ ] **Step 1: Check on the dev server** (live data, no order submitted). Until the data change, `minQty` isn't live, so check min behaviour via the tests.
  - 아이국수 shows the chips "2개 $17 … 6개~ $7.50/개".
  - The steppers: 일반맛 2 + 시금치맛 1 → summary 3개 $24.00, and the 3개 chip is active.
  - − to 0 removes the line.
  - The cart matches.
  - 당근구마: the add button is above the description.
- [ ] **Step 2: Whole-branch review** by a fresh reviewer; fix Important findings with a test first.
- [ ] **Step 3: After the user's yes:**
  - fast-forward main and push (account switch);
  - check that the live bundle matches the local build;
  - set 아이국수 `minQty: 2` via REST with an `updateTime` precondition;
  - live cart check: 1 box is blocked with the note, 2 boxes $17, and 2+1 $24.
