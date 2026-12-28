import { useEffect, useState } from "react";
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Budget } from "../api";
import { kg, pct } from "../format";
import { CountUp, Kicker } from "./kit";

const t = (x: number) => `${(x / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} t`;

/** This year's carbon budget: predicted vs goal, and a donut of the goal used so far. */
export function BudgetCard({ b, year, canEdit, onEditGoal }: { b: Budget; year: number; canEdit?: boolean; onEditGoal?: () => void }) {
  const used = Math.min(b.used_kg, b.goal_kg), over = b.over_kg, rem = b.remaining_kg;
  const total = used + rem + over || 1;
  const R = 54, C = 2 * Math.PI * R;
  const segs = [{ v: used, c: "var(--series-prop)", l: "Used so far" }, { v: over, c: "var(--color-warn)", l: "Over the goal" }, { v: rem, c: "var(--color-sage)", l: "Left in the goal" }];
  let off = 0;
  const onPace = b.pace_gap_kg <= 0;
  return (
    <section className="surface rise grid gap-6 rounded-[28px] p-5 sm:grid-cols-[1fr_1fr_auto] sm:items-center sm:p-6" aria-label={`Carbon budget ${year}`}>
      <div>
        <Kicker>Predicted {year}</Kicker>
        <p className="mt-2 font-serif text-[44px] leading-none tracking-tight"><CountUp value={b.predicted_kg / 1000} format={(x) => x.toFixed(1)} /><span className="ml-1 font-sans text-base text-muted">t CO₂e</span></p>
        <p className="mt-2 text-sm text-muted">{onPace ? "On pace to stay within the goal" : <>On pace to miss the goal by <strong className="text-warn">{t(b.pace_gap_kg)}</strong></>}</p>
      </div>
      <div>
        <Kicker>Goal {year}</Kicker>
        <p className="mt-2 font-serif text-[44px] leading-none tracking-tight"><CountUp value={b.goal_kg / 1000} format={(x) => x.toFixed(1)} /><span className="ml-1 font-sans text-base text-muted">t CO₂e</span></p>
        <p className="mt-2 text-xs text-muted">{b.goal_note}{canEdit && onEditGoal && <> · <button onClick={onEditGoal} className="text-accent underline">change goal</button></>}</p>
      </div>
      <div className="flex items-center gap-4">
        <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label={`${pct(b.used_kg / (b.goal_kg || 1))} of the goal used so far`}>
          <g transform="rotate(-90 70 70)">
            <circle cx="70" cy="70" r={R} fill="none" stroke="var(--color-panel-2)" strokeWidth="16" />
            {segs.map((s) => { const len = (s.v / total) * C; const el = s.v > 0 && (
              <circle key={s.l} cx="70" cy="70" r={R} fill="none" stroke={s.c} strokeWidth="16" strokeLinecap="butt"
                strokeDasharray={`${Math.max(len - 2, 0)} ${C}`} strokeDashoffset={-off} style={{ transition: "stroke-dasharray .9s ease" }} />);
              off += len; return el; })}
          </g>
          <text x="70" y="66" textAnchor="middle" className="fill-[var(--color-text)] font-serif" fontSize="24">{pct(b.used_kg / (b.goal_kg || 1))}</text>
          <text x="70" y="86" textAnchor="middle" className="fill-[var(--color-muted)]" fontSize="11">of goal used</text>
        </svg>
        <ul className="space-y-1.5 text-xs">
          {segs.filter((s) => s.v > 0).map((s) => <li key={s.l} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: s.c }} />{s.l}<span className="tabular-nums text-muted">{t(s.v)}</span></li>)}
          <li className="pt-1 text-muted">{b.months_measured.length} months measured</li>
        </ul>
      </div>
    </section>
  );
}

/** A minute-by-minute heatmap: one hue, light → dark, "now" ringed. Values come from the server model. */
export function Heatmap({ rows, cols, now, unit, title, note, updated, onTick }: {
  rows: { name: string; values: number[] }[]; cols: string[]; now: number; unit: string; title: string; note: string; updated: string; onTick?: () => void;
}) {
  const [clock, setClock] = useState(new Date());
  useEffect(() => {
    const s = setInterval(() => setClock(new Date()), 1000);
    const m = setInterval(() => onTick?.(), 60_000);
    return () => { clearInterval(s); clearInterval(m); };
  }, [onTick]);
  const max = Math.max(...rows.flatMap((r) => r.values), 0.0001);
  const secs = 60 - clock.getSeconds();
  return (
    <section className="surface relative flex h-full flex-col overflow-hidden rounded-[28px] p-5 sm:p-6" aria-label={title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><Kicker>Modelled load · refreshes every minute</Kicker><h2 className="mt-1 font-serif text-2xl">{title}</h2></div>
        <div className="text-right text-xs text-muted">
          <p className="flex items-center justify-end gap-1.5"><span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-accent" /></span>
            {clock.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</p>
          <p>refresh in {secs}s · model {new Date(updated).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</p>
        </div>
      </div>
      <div className="mt-4 flex-1 overflow-x-auto">
        <div className="grid min-w-[560px] gap-[3px]" style={{ gridTemplateColumns: `minmax(110px, 9rem) repeat(${cols.length}, minmax(0, 1fr))` }}>
          <span />
          {cols.map((c, i) => <span key={c} className={`pb-1 text-center text-[10px] tabular-nums ${i === now ? "font-semibold text-accent" : "text-muted"}`}>{c}</span>)}
          {rows.map((r) => (
            <div key={r.name} className="contents">
              <span className="truncate pr-2 text-[12.5px] leading-[44px]" title={r.name}>{r.name}</span>
              {r.values.map((v, i) => {
                const k = v / max;
                return (
                  <span key={i} title={`${r.name} · ${cols[i]}: ${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })} ${unit}`}
                    className={`heat-cell h-[44px] rounded-[6px] ${i === now ? "ring-2 ring-[var(--color-champagne)] ring-offset-1 ring-offset-[var(--color-panel)]" : ""}`}
                    style={{ background: v > 0 ? `color-mix(in oklab, var(--series-prop) ${Math.round(12 + k * 88)}%, var(--color-panel-2))` : "var(--color-panel-2)",
                      animationDelay: `${(i * 15 + r.name.length * 7) % 900}ms` }} />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[11px] text-muted">
        <span className="flex items-center gap-2">less
          <span className="h-2.5 w-28 rounded-full" style={{ background: "linear-gradient(90deg, color-mix(in oklab, var(--series-prop) 12%, var(--color-panel-2)), var(--series-prop))" }} />
          more ({unit})</span>
        <span className="max-w-md">{note}</span>
      </div>
    </section>
  );
}

const tip = { background: "var(--color-panel)", border: "1px solid var(--color-line)", borderRadius: 12, color: "var(--color-text)" };

/** Animated vertical bars (one hue, the largest emphasised), each labelled. */
export function VBars({ data, title, kicker }: { data: { name: string; kg: number }[]; title: string; kicker: string }) {
  const d = data.map((x) => ({ ...x, t: x.kg / 1000, label: kg(x.kg) }));
  return (
    <section className="surface rounded-[28px] p-5 sm:p-6">
      <Kicker>{kicker}</Kicker><h2 className="mt-1 font-serif text-2xl">{title}</h2>
      <div className="mt-4 h-72" role="img" aria-label={`${title}: ${d.map((x) => `${x.name} ${x.label}`).join(", ")}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={d} margin={{ top: 24, right: 8, left: 8, bottom: 4 }}>
            <XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} tick={{ fill: "var(--color-muted)", fontSize: 11 }} height={48}
              tickFormatter={(v: string) => (v.length > 14 ? v.replace(" block", "").replace(" and ", " & ") : v)} />
            <YAxis hide />
            <Tooltip contentStyle={tip} cursor={{ fill: "var(--color-panel-2)" }} formatter={(v) => [kg(Number(v) * 1000), "CO₂e / year"]} />
            <Bar dataKey="t" radius={[10, 10, 4, 4]} maxBarSize={56} animationDuration={1100} animationEasing="ease-out">
              {d.map((x, i) => <Cell key={x.name} fill={i === 0 ? "var(--ramp-1)" : "var(--ramp-2)"} />)}
              <LabelList dataKey="label" position="top" fill="var(--color-text)" fontSize={11} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

/** The narrow, tall "predicted" pillar that sits next to the heatmap, with all three scopes. */
export function ScopePillar({ total, low, high, scopes, label, note }: { total: number; low?: number; high?: number; scopes: Record<string, number>; label: string; note?: string }) {
  const s3 = scopes["3"] ?? 0;
  const rows = [
    { k: "1", t: "Scope 1", d: "fuel burned on site / own vehicles" },
    { k: "2", t: "Scope 2", d: "grid electricity" },
    { k: "3", t: "Scope 3", d: "commuting, contracted travel, waste" },
  ];
  const sum = rows.reduce((a, r) => a + (scopes[r.k] ?? 0), 0) || 1;
  return (
    <section className="hero grain relative flex h-full flex-col overflow-hidden rounded-[28px] p-6">
      <div aria-hidden className="aura pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full blur-2xl" style={{ background: "radial-gradient(circle, #d4b67a88, transparent 70%)" }} />
      <p className="relative text-[12px] uppercase tracking-[0.22em] text-[#d4b67a]">{label}</p>
      <p className="relative mt-3 font-serif text-6xl leading-none text-[#f6f0e1]"><CountUp value={total / 1000} format={(x) => x.toFixed(1)} /></p>
      <p className="relative text-sm text-[#c5d2c3]">t CO₂e a year{low !== undefined && high !== undefined ? ` · ${t(low)}–${t(high)}` : ""}</p>
      <div className="relative mt-6 flex h-3 overflow-hidden rounded-full bg-white/10" aria-hidden>
        {rows.map((r, i) => <span key={r.k} style={{ width: `${((scopes[r.k] ?? 0) / sum) * 100}%`, background: ["#d4ead0", "#8fbf9c", "#d4b67a"][i] }} />)}
      </div>
      <ul className="relative mt-5 flex-1 space-y-4">
        {rows.map((r, i) => (
          <li key={r.k}>
            <p className="flex items-center justify-between text-sm text-[#f3eee0]"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: ["#d4ead0", "#8fbf9c", "#d4b67a"][i] }} />{r.t}</span>
              <span className="tabular-nums">{t(scopes[r.k] ?? 0)}</span></p>
            <p className="ml-[18px] text-[11px] text-[#a9bba9]">{r.d}</p>
          </li>
        ))}
      </ul>
      {note && s3 > 0 && <p className="relative mt-4 text-[11px] leading-relaxed text-[#a9bba9]">{note}</p>}
    </section>
  );
}
