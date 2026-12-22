
# Project Overview: NOVO MARKET (Premium Korean Baby & Kids Food)
React와 Firebase를 기반으로 한 아기 음식/이유식 전문 이커머스 플랫폼입니다.
관리자 페이지(`src/novo-admin-dashboard.jsx`, `/admin`)와 고객 페이지(`src/novo-market-v2.jsx`, `/`)로 구성되어 있습니다. 라우팅은 `src/main.jsx`(react-router-dom)에 있습니다.

## 1. Tech Stack
- **Frontend:** React (Functional Components, Hooks), Vite 빌드 (`npm run dev` / `npm run build` → `dist`)
- **Backend & DB:** Firebase 프로젝트 `novo-market-us` (Firestore, Storage, Auth) - `src/firebase.js`에서 함수를 import 하여 사용
- **서버:** Vercel 서버 함수 `api/`(`api/order.js` 손님용, `api/admin.js` 관리자용) + `server/`(firebase-admin, 트랜잭션 저장소 `server/store.js`, 계산 `server/lifecycle.js`). 브라우저 쪽 호출은 `src/api.js`. 열쇠는 Vercel 환경 변수 `FIREBASE_SERVICE_ACCOUNT`(`VITE_` 접두사 금지). 개발 중에는 `npm run dev:emu`의 Vite가 같은 포트에서 `/api`를 에뮬레이터로 처리합니다. 테스트: `npm test`(순수), `npm run test:emu`, `npm run test:rules`(둘은 에뮬레이터라 Java 필요).
- **Styling:** 외부 CSS 프레임워크(Tailwind 등)를 사용하지 않고 **Inline CSS** 사용. 예외로 `src/styles.css`에 전역 스타일, 폰트, 눌림·포커스 효과가 있습니다. 고객 페이지의 데스크톱 레이아웃은 컴포넌트 안에서 `useWidth()`로 나눕니다(`wide` = 960px 이상).
- **Icons:** 아이콘 라이브러리를 쓰지 않습니다. 관리자 페이지는 **Emoji**, 고객 페이지는 파일 안의 인라인 SVG 세트(`Ico` + `I.home`, `I.bag` 등)를 씁니다.

## 2. Architecture & UI Rules (매우 중요)
- **Inline Styles:** 모든 스타일은 컴포넌트 내부에 인라인 객체로 정의되어 있습니다. 코드를 추가할 때 기존에 정의된 테마 상수(C, B, BTN, INP 등)를 반드시 재사용하세요.
  - 예 (Customer): `C = { ink:"#1D1D1F", pri:"#2E7D45", priL:"#EAF5EC", sale:"#CF3B4C", danger:"#C8323F", fill:"#F5F5F7", ... }` (같은 색이 `src/styles.css`의 `--novo-*` CSS 변수에도 있음)
  - 예 (Admin): `C = { bg:"#F0F2F5", primary:"#2D5A3D", accent:"#D4956A", ... }`
- **I18n (다국어):** 고객 페이지는 한국어(ko)와 영어(en)를 지원합니다. 하드코딩된 텍스트를 피하고 반드시 `T` 객체(Dictionary)에 언어별 텍스트를 추가한 뒤, `t.키워드` 형태로 렌더링하세요.
- **Font:** 고객 페이지는 본문에 `Pretendard`(상수 `FT`), 제목·가격에 나눔스퀘어라운드(`NV Round`, 상수 `FD`)를 씁니다. 두 폰트 모두 `src/styles.css`에서 불러옵니다. 관리자 페이지는 인라인 `DM Sans`, `DM Serif Display`.

## 3. Core Business Logic (절대 임의로 수정하지 말 것)
1. **결제 및 재고 로직 (Deferred Payment, 서버가 주문과 재고를 관리):**
   - 즉시 결제(PG 연동)가 아닌 **Venmo, Zelle 송금 방식**입니다(현금 없음).
   - 주문은 브라우저가 직접 쓰지 않고 서버(`api/order.js` → `server/store.js`, 규칙은 `server/lifecycle.js`)가 만듭니다. **주문을 만들 때 서버가 재고를 잡아 둡니다**(`stockDeducted: true`). 상태는 `pending_payment`가 됩니다.
   - 고객이 **"송금했어요"(`orderApi("paid")`)를 눌러도 재고는 바뀌지 않고**, 상태만 `payment_submitted`로 바뀝니다. 잡아 둔 재고는 주문이 취소될 때만 돌아가며, 기한(24시간)이 지나도 자동으로 풀지 않고 사장님이 확인한 뒤 취소합니다.
   - 주문은 비밀 링크(`/o/<토큰>`)로만 봅니다. 이 기기에서 한 주문의 토큰만 기기에 기억하며(`/orders`), 전화번호+이름으로 주문을 조회하는 기능은 없습니다. 주문 수정·취소도 서버가 판단합니다(`orderApi("edit")`, `orderApi("cancel")`).
2. **배송 정책 (Delivery Methods):**
   - `delivery` (일반 택배): 우편번호(ZIP) 기반 배송비 계산 (`getShipCost` 함수, `src/shipping.js`).
   - `irvine` (얼바인 배달): 무료. 게이트 코드(Gate Code) 입력란 활성화. (공개 화면에서는 보이지 않고, 서버와 관리자 화면이 계속 받음)
   - `irvine_pickup` (얼바인 픽업): 무료. 주소·ZIP 필수(얼바인 밖 주소도 받고 관리자 화면에 표시만). 손님 화면·메일에는 "장소와 시간은 주문 후 알려드려요"만 말하고, 배달·얼바인 주소·영업시간은 쓰지 않음. 가게가 가져다드리기로 하면 관리자가 `irvine`으로 바꿈.
   - `buena_park` (부에나파크 픽업): 무료. 주소 입력란 숨김. 이 경우도 Venmo/Zelle로 미리 결제합니다(현금 없음).
   - 150달러(`FREE_SHIP`) 이상 구매 시 무료 배송(할인 후 금액 기준).
3. **가격 계산 (Pricing):**
   - 일반 가격(`price`), 세일 가격(`salePrice`), 수량별 할인 가격(`tiered`)이 존재합니다.
   - 가격 계산 시 반드시 제공된 헬퍼 함수 `basePrice()`와 `tieredPrice()`를 사용하세요. 두 함수는 `src/pricing.js`에 있습니다.
   - 장바구니·주문 줄의 단가는 `lineUnitPrice(product, line, lines)`로 계산합니다. 상품에 `mixMatch: true`가 있으면 같은 상품의 옵션(맛) 수량을 합쳐 할인 구간을 정합니다. 테스트: `npm test`.
   - **주문 금액(상품 합계·쿠폰 할인·배송비·합계)은 `computeTotals()`(`src/totals.js`)로만 계산합니다.** 서버가 주문을 만들고 고칠 때 쓰는 함수이며, 고객 화면의 미리보기도 같은 함수를 씁니다(배송비 규칙은 `src/shipping.js`). 퍼센트 쿠폰의 값 10은 10%이고, 쿠폰 최소 주문액을 확인합니다. 화면에서 따로 금액을 계산하지 마세요.

## 4. Claude 코딩 가이드라인
- **Do not break existing flow:** 기존의 `useEffect` 구독 모델이나 Firebase CRUD 함수 명칭을 임의로 변경하지 마세요.
- **Code Style:** 현재 코드는 매우 압축되어 있습니다(한 줄에 여러 로직). 제가 새로운 기능이나 버그 수정을 요청할 때, 변경되는 부분만 가독성 있게 포맷팅하여 작성해 주고, 불필요하게 전체 코드를 다시 출력하지 마세요.
- **No external libraries:** UI 구현 시 별도의 설치가 필요한 라이브러리(ex: `framer-motion`, `lucide-react`, `styled-components`)를 절대 추가하지 말고 순수 React와 Inline CSS만으로 해결하세요.

## 5. 배포 (Deploy)
- `origin` = GitHub `novomarketus-cell/novo-market` (공개 저장소). **`main`에 push하면 Vercel이 곧바로 www.novomarket.us 프로덕션에 배포합니다.** 사용자의 명시적인 승인 없이 `origin main`에 push하지 마세요.
- `tintcrew` 리모트(`tintcrew/novo-market`)는 예전 복사본이며 배포와 무관합니다.
- 공개 저장소이므로 비밀번호, API 시크릿, 고객 정보를 커밋하지 마세요.