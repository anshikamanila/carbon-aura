import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { daily, type AlertItem, type CheckDay, type Goal } from "../api";
import { kg, pct } from "../format";
import { Icon } from "./Icon";
import { CountUp, isoDay } from "./kit";

const LEVEL_LABEL: Record<string, string> = { less: "Less", usual: "Usual", more: "More" };

/** One-tap check-ins for a category: the routine is pre-selected; tapping a chip confirms what really happened. */
export function CheckInChips({ cat, data, day, chips, onChange }: {
  cat: "electricity" | "cooking_gas" | "waste"; data: CheckDay; day: string;
  chips: { meal_minutes: number[]; appliance_hours: number[]; waste_levels: Record<string, number> }; onChange: (d: CheckDay) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const c = data.categories?.[cat];
  if (!c) return null;
  const past = day <= isoDay(new Date());
  const set = (kind: string, item: string, value: number | null) => {
    setBusy(item);
    daily.check({ day, kind, item_id: item, value }).then(onChange).finally(() => setBusy(null));
  };
  const calib = data.rates?.calibration[cat];
  return (
    <div className="space-y-3">
      {c.items.filter((i) => cat !== "electricity" || i.usual > 0 || i.confirmed).map((i) => {
        const opts: { v: number; t: string }[] = i.kind === "waste"
          ? Object.entries(chips.waste_levels).map(([k, v]) => ({ v, t: LEVEL_LABEL[k] ?? k }))
          : (i.kind === "cooking" ? chips.meal_minutes : chips.appliance_hours).map((v) => ({ v, t: i.kind === "cooking" ? `${v}m` : `${v}h` }));
        if (!opts.some((o) => o.v === i.value)) opts.push({ v: i.value, t: i.kind === "cooking" ? `${i.value}m` : `${i.value}h` });
        opts.sort((a, b) => a.v - b.v);
        return (
          <div key={i.item_id}>
            <p className="flex items-center justify-between text-xs"><span className="font-medium text-text">{i.label}</span>
              <span className={i.confirmed ? "text-accent" : "text-muted"}>{i.confirmed ? "✓ confirmed" : "usual, tap to confirm"}</span></p>
            <div className="no-scrollbar mt-1.5 flex gap-1.5 overflow-x-auto" role="radiogroup" aria-label={i.label}>
              {opts.map((o) => {
                const on = o.v === i.value;
                return (
                  <button key={o.v} role="radio" aria-checked={on} disabled={!past || busy === i.item_id}
                    onClick={() => set(i.kind, i.item_id, o.v)}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs tabular-nums transition-all duration-200 ${on
                      ? i.confirmed ? "bg-cta text-cta-ink shadow-[var(--shadow-soft)]" : "bg-accent-soft text-accent ring-1 ring-accent/50 ring-dashed"
                      : "bg-panel text-muted ring-1 ring-line hover:text-text"} disabled:opacity-50`}>{o.t}</button>
                );
              })}
            </div>
          </div>
        );
      })}
      {calib && <p className="text-[11px] text-muted">Calibrated ×{calib.toFixed(2)} to {data.rates?.calibration_note[cat]}.</p>}
      {cat === "cooking_gas" && data.rates && <p className="text-[11px] text-muted">Burner rate {data.rates.lpg_kg_per_hour} kg/h: {data.rates.lpg_source}.</p>}
    </div>
  );
}

export function NoRoutine() {
  return <p className="text-xs text-muted"><Link to="/inputs/home" className="text-accent underline">Set up your home routine</Link> (2 min) to check in with one tap instead of waiting for the bill.</p>;
}

/** This month's goal, split into a week and a day, against what the ticked targets claim. */
export function GoalStrip({ day }: { day: string }) {
  const [g, setG] = useState<Goal | null>(null);
  useEffect(() => { daily.goal(day).then(setG).catch(() => undefined); }, [day]);
  if (!g?.has_goal) return null;
  const share = (g.claimed_month_kg ?? 0) / (g.cut_month_kg || 1);
  const pace = (g.day_of_month ?? 1) / (g.days_in_month ?? 30);
  return (
    <div className="mb-5 grid gap-4 rounded-2xl bg-panel-2/60 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
      <div>
        <p className="text-sm"><span className="font-medium">Goal: {pct(g.goal_pct ?? 0)} less than {g.baseline_period}</span>
          <span className="text-muted"> · cut {kg(g.cut_month_kg ?? 0)} this month = {kg(g.cut_week_kg ?? 0)} a week = <strong className="text-text">{kg(g.cut_day_kg ?? 0)} today</strong></span></p>
        <div className="relative mt-2.5 h-2 overflow-hidden rounded-full bg-panel" role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemax={100} aria-label="Goal progress this month">
          <div className="h-full rounded-full bg-accent transition-all duration-1000" style={{ width: `${Math.min(1, share) * 100}%` }} />
          <span className="absolute inset-y-0 w-0.5 bg-champagne" style={{ left: `${pace * 100}%` }} title="where you should be today" />
        </div>
        <p className="mt-1.5 text-[11px] text-muted">Ticked so far: {kg(g.claimed_month_kg ?? 0)} ({g.on_track ? "on pace" : "behind pace"}). Estimates until this month's bill confirms them.</p>
      </div>
      <p className="font-serif text-3xl tabular-nums"><CountUp value={Math.min(share, 9.99) * 100} format={(x) => `${Math.round(x)}%`} /></p>
    </div>
  );
}

/** Bill cross-check results: shown until the user dismisses them. */
export function BillAlerts() {
  const [a, setA] = useState<AlertItem[]>([]);
  useEffect(() => { daily.alerts().then((x) => setA(x.alerts.filter((y) => !y.seen))).catch(() => undefined); }, []);
  if (!a.length) return null;
  return (
    <div className="mt-4 space-y-2">
      {a.map((x) => {
        const ok = x.points > 0;
        const gas = x.category.startsWith("gas");
        const w = x.detail as Record<string, number | string | null>;
        return (
        <div key={x.id} role={ok ? "status" : "alert"} className={`rise flex items-start gap-3 rounded-2xl px-4 py-3 text-sm ring-1 ${ok ? "bg-accent-soft ring-accent/30" : "bg-warn/10 ring-warn/30"}`}>
          <Icon name={gas ? "flame" : ok ? "check" : "bolt"} size={18} className={`mt-0.5 shrink-0 ${ok ? "text-accent" : "text-warn"}`} />
          <div className="flex-1">
            <p className={`font-medium ${ok ? "text-accent" : "text-warn"}`}>{gas ? "Gas" : "Electricity"} bill check, {String(x.period).replace("..", " → ")}: {ok ? "+" : ""}{x.points} EcoPoints</p>
            <p className="mt-0.5 text-text/80">{x.reason}</p>
            {!gas && w.weather_kwh != null && Number(w.weather_kwh) !== 0 && <p className="mt-1 text-xs text-muted">Weather-adjusted at your Home address: {Number(w.weather_kwh) > 0 ? "+" : ""}{w.weather_kwh} kWh expected ({w.weather_source}); compared with {w.baseline_kind}.</p>}
            {!gas && (w.weather_kwh == null || Number(w.weather_kwh) === 0) && <p className="mt-1 text-xs text-muted">Compared with {w.baseline_kind}. Set a Home address in Inputs → Travel routes → My places to adjust for weather.</p>}
          </div>
          <button onClick={() => daily.seen(x.id).then(() => setA(a.filter((y) => y.id !== x.id)))} className="text-xs text-muted underline">Got it</button>
        </div>
        );
      })}
    </div>
  );
}
