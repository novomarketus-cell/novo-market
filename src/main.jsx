import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import NovoMarket from "./novo-market-v2";
import "./styles.css";

// The admin screen is only needed at /admin, so customers do not download it
const Admin = lazy(() => import("./novo-admin-dashboard"));

/* Fallback screens live outside the customer page's language state, so they show Korean and English together.
   Colors and fonts match the customer page (C and FT in novo-market-v2.jsx); INSTA is the same handle the page links to. */
const INSTA = "novo_market_us";
const FALL = {
  wrap: { minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: "#FFFFFF", fontFamily: "'Pretendard Variable','Pretendard',-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',sans-serif", color: "#1D1D1F" },
  box: { maxWidth: 380, textAlign: "center" },
  logo: { fontFamily: "'NV Round','Pretendard Variable','Pretendard',-apple-system,sans-serif", fontWeight: 800, fontSize: 18, letterSpacing: 1, color: "#2E7D45", marginBottom: 28 },
  h: { fontSize: 22, fontWeight: 700, margin: "0 0 10px", lineHeight: 1.35 },
  p: { fontSize: 15, color: "#6E6E73", margin: "0 0 6px", lineHeight: 1.6 },
  btn: { display: "inline-block", marginTop: 24, border: "none", cursor: "pointer", fontFamily: "inherit", fontWeight: 600, fontSize: 16, background: "#2E7D45", color: "#FFFFFF", borderRadius: 999, padding: "16px 28px", textDecoration: "none", lineHeight: 1.2 },
  contact: { marginTop: 24, fontSize: 13, color: "#6E6E73", lineHeight: 1.6 },
  link: { color: "#2E7D45", fontWeight: 700, textDecoration: "none" },
};

function Contact() {
  return (
    <div style={FALL.contact}>
      문의는 인스타그램으로 연락주세요 · Questions? Message us on Instagram<br />
      <a href={`https://instagram.com/${INSTA}`} target="_blank" rel="noreferrer" style={FALL.link}>@{INSTA}</a>
    </div>
  );
}

// React has no hook for catching render errors, so this one has to be a class
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error, info) { console.error("Page crashed:", error, info && info.componentStack); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={FALL.wrap}><div style={FALL.box}>
        <div style={FALL.logo}>NOVO MARKET</div>
        <h1 style={FALL.h}>문제가 생겼어요<br />Something went wrong</h1>
        <p style={FALL.p}>페이지를 불러오는 중 오류가 발생했어요. 새로고침하면 대부분 해결돼요.</p>
        <p style={FALL.p}>The page hit an error. Reloading usually fixes it.</p>
        <button type="button" onClick={() => window.location.reload()} style={FALL.btn}>새로고침 · Reload</button>
        <Contact />
      </div></div>
    );
  }
}

function NotFound() {
  return (
    <div style={FALL.wrap}><div style={FALL.box}>
      <div style={FALL.logo}>NOVO MARKET</div>
      <h1 style={FALL.h}>페이지를 찾을 수 없어요<br />Page not found</h1>
      <p style={FALL.p}>주소가 바뀌었거나 없는 페이지예요.</p>
      <p style={FALL.p}>This page doesn't exist or has moved.</p>
      <a href="/" style={FALL.btn}>홈으로 · Back to shop</a>
      <Contact />
    </div></div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <Routes>
          {/* One layout route keeps NovoMarket mounted (cart and all) when the address moves between / and /p/<id> and /o/<token> and /orders */}
          <Route element={<NovoMarket />}>
            <Route path="/" element={null} />
            <Route path="/p/:productId" element={null} />
            <Route path="/o/:token" element={null} />
            <Route path="/orders" element={null} />
          </Route>
          <Route path="/admin" element={<Suspense fallback={null}><Admin /></Suspense>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </ErrorBoundary>
    </BrowserRouter>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
