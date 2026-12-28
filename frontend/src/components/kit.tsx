import { useEffect, useRef, useState } from "react";
import type { CatStatus } from "../types";

/** Apple-style segmented control with a sliding thumb. */
export function Segmented<T extends string>({ value, options, onChange, label, size = "md" }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; size?: "sm" | "md";
}) {
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div role="radiogroup" aria-label={label} className="relative inline-grid rounded-full bg-panel-2 p-1 ring-1 ring-line"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      <span aria-hidden className="absolute inset-y-1 left-1 rounded-full bg-panel shadow-[var(--shadow-soft)] ring-1 ring-line transition-transform duration-300 ease-[cubic-bezier(.3,.7,.2,1)]"
        style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${idx * 100}%)` }} />
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={`relative z-10 font-medium transition-colors ${size === "sm" ? "px-3 py-1 text-xs" : "px-4 py-1.5 text-[13px] sm:px-5"} ${o.value === value ? "text-text" : "text-muted hover:text-text"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const STATUS: Record<CatStatus, { text: string; tone: string; hint: string }> = {
  measured: { text: "Measured", tone: "bg-accent-soft text-accent", hint: "From your bills or meter readings" },
  entered: { text: "Entered", tone: "bg-accent-soft text-accent", hint: "Typed in by you" },
  estimated: { text: "Estimated", tone: "bg-panel-2 text-muted", hint: "Your estimate, or a default" },
  pro_rated: { text: "Pro-rated", tone: "bg-panel-2 text-muted", hint: "Your monthly figure spread evenly over the days" },
  predicted: { text: "Predicted", tone: "bg-warn/10 text-warn", hint: "No record for this period yet: predicted from your latest month" },
  from_routes: { text: "From routes", tone: "bg-accent-soft text-accent", hint: "Your common routes, day by day" },
  from_checkins: { text: "Check-ins", tone: "bg-accent-soft text-accent", hint: "Your daily check-ins, calibrated to your bills" },
  no_data: { text: "No data", tone: "bg-panel-2 text-muted", hint: "Nothing recorded yet" },
};

export function StatusPill({ s }: { s: CatStatus }) {
  const v = STATUS[s];
  return <span title={v.hint} className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] ${v.tone}`}>{v.text}</span>;
}

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Smoothly counts from the previous value to the new one (instant with reduced motion). */
export function useCountUp(value: number, ms = 900): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (reduced()) { setShown(value); from.current = value; return; }
    const start = performance.now(), a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value, ms]);
  return shown;
}

export function CountUp({ value, format }: { value: number; format: (x: number) => string }) {
  const v = useCountUp(value);
  return <span className="tabular-nums">{format(v)}</span>;
}

/** Tiny trend line; the last point is marked. Values come from the engine (previous windows). */
export function Sparkline({ values, label, w = 120, h = 34 }: { values: number[]; label: string; w?: number; h?: number }) {
  if (values.length < 2 || values.every((v) => v === 0)) return <span className="text-xs text-muted">no trend yet</span>;
  const max = Math.max(...values), min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [4 + (i * (w - 8)) / (values.length - 1), h - 4 - ((v - min) / span) * (h - 10)]);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} role="img" aria-label={label} className="overflow-visible">
      <path d={`${d} L${last[0]},${h} L4,${h} Z`} fill="var(--color-accent)" opacity={0.08} className="fill-in" />
      <path key={d} d={d} pathLength={1} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="draw" />
      <circle cx={last[0]} cy={last[1]} r={3.5} fill="var(--color-panel)" stroke="var(--color-accent)" strokeWidth={2} className="fill-in" />
    </svg>
  );
}

export function Kicker({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-champagne">{children}</p>;
}

export function PageTitle({ kicker, title, children, right }: { kicker: string; title: string; children?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pt-8">
      <div>
        <Kicker>{kicker}</Kicker>
        <h1 className="mt-2 font-serif text-[32px] leading-tight tracking-tight sm:text-[40px]">{title}</h1>
        {children && <div className="mt-2 max-w-2xl text-[15px] text-muted">{children}</div>}
      </div>
      {right}
    </header>
  );
}

export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="surface rounded-3xl px-6 py-12 text-center">
      <p className="font-serif text-2xl">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="mt-5 flex justify-center gap-3">{action}</div>}
    </div>
  );
}

export const btnPrimary = "inline-flex items-center gap-2 rounded-full bg-cta px-4 py-2 text-sm font-medium text-cta-ink shadow-[var(--shadow-soft)] transition hover:brightness-110 disabled:opacity-50";
export const btnGhost = "inline-flex items-center gap-2 rounded-full border border-line bg-panel px-4 py-2 text-sm text-text transition hover:border-accent disabled:opacity-50";

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDays = (iso: string, n: number) => { const [y, m, d] = iso.split("-").map(Number); return isoDay(new Date(y, m - 1, d + n)); };
export const dayLabel = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }); };
