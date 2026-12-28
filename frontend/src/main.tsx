import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./index.css";

// Saved theme choice (light / dark); none = follow the system.
try { const th = localStorage.getItem("ca-theme"); if (th) document.documentElement.dataset.theme = th; } catch { /* storage blocked */ }

// Cards and hero panels glide in as they scroll into view (skipped for people who prefer reduced motion).
function setupReveal() {
  if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { (e.target as HTMLElement).dataset.rv = "1"; io.unobserve(e.target); }
  }), { rootMargin: "0px 0px -6% 0px", threshold: 0.06 });
  const scan = () => document.querySelectorAll<HTMLElement>(".surface:not([data-rv]), .hero:not([data-rv])").forEach((el, i) => {
    el.dataset.rv = "0";
    el.style.transitionDelay = `${Math.min(i % 4, 3) * 70}ms`;
    io.observe(el);
  });
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
}
setupReveal();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
