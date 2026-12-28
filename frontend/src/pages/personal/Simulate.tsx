import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { me } from "../../api";
import { MODE_DEFAULT } from "../../components/RoutesToday";
import { CountUp, Empty, Kicker, Segmented, btnGhost } from "../../components/kit";
import { inr, kg, monthLabel, pct } from "../../format";
import type { WhatIfBase, WhatIfResult } from "../../types";

type TripState = { mode: string; factor_id: string; km: number; occupancy: number; days: number };
type Preset = { id: string; label: string; apply: (s: Sim, b: WhatIfBase) => Sim };
interface Sim { trips: Record<string, TripState>; elec: number; lpg: number; waste: number }

const MOTOR = ["cab", "car", "two_wheeler", "auto"];
const PRESETS: Preset[] = [
  { id: "bus", label: "Bus instead of motor trips", apply: (s) => ({ ...s, trips: Object.fromEntries(Object.entries(s.trips).map(([k, t]) => [k, MOTOR.includes(t.mode) ? { ...t, mode: "bus", factor_id: "bus_intracity", occupancy: 1 } : t])) }) },
  { id: "share", label: "Share every ride", apply: (s) => ({ ...s, trips: Object.fromEntries(Object.entries(s.trips).map(([k, t]) => [k, ["cab", "car", "auto"].includes(t.mode) ? { ...t, occupancy: t.occupancy + 1 } : t])) }) },
  { id: "elec", label: "Use 20% less electricity", apply: (s) => ({ ...s, elec: -20 }) },
  { id: "gas", label: "15% less cooking gas", apply: (s) => ({ ...s, lpg: -15 }) },
  { id: "waste", label: "Compost half the waste", apply: (s) => ({ ...s, waste: -50 }) },
  { id: "fewer", label: "One day less on each route", apply: (s) => ({ ...s, trips: Object.fromEntries(Object.entries(s.trips).map(([k, t]) => [k, { ...t, days: Math.max(0, t.days - 1) }])) }) },
];

function Slider({ id, label, value, min, max, step, onChange, fmt }: { id: string; label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt: (v: number) => string }) {
  const p = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="flex items-baseline justify-between"><label htmlFor={id} className="text-sm">{label}</label><span className="tabular-nums text-sm font-medium">{fmt(value)}</span></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))}
        className="mt-2 h-2 w-full cursor-pointer appearance-none rounded-full accent-[var(--color-accent)]"
        style={{ background: `linear-gradient(90deg, var(--color-accent) ${p}%, var(--color-panel-2) ${p}%)` }} />
    </div>
  );
}

const initial = (b: WhatIfBase): Sim => ({
  trips: Object.fromEntries((b.trips ?? []).map((t) => [t.id, { mode: t.mode, factor_id: t.factor_id, km: t.one_way_km, occupancy: t.occupancy, days: t.days_per_week }])),
  elec: 0, lpg: 0, waste: 0,
});

export function Months() {
  const [base, setBase] = useState<WhatIfBase | null>(null);
  const [sim, setSim] = useState<Sim | null>(null);
  const [months, setMonths] = useState<"3" | "6" | "12">("6");
  const [res, setRes] = useState<WhatIfResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [preset, setPreset] = useState<string | null>(null);

  useEffect(() => { me.whatifBase().then((b) => { setBase(b); if (b.has_data) setSim(initial(b)); }).catch((e: Error) => setErr(e.message)); }, []);

  const changes = useMemo(() => {
    if (!sim || !base?.trips) return [];
    const out: { type: string; params: Record<string, unknown> }[] = [];
    for (const t of base.trips) {
      const s = sim.trips[t.id];
      const p: Record<string, unknown> = {};
      if (s.mode !== t.mode) { p.mode = s.mode; p.factor_id = s.factor_id ?? MODE_DEFAULT[s.mode].factor_id; }
      if (s.km !== t.one_way_km) p.one_way_km = s.km;
      if (s.occupancy !== t.occupancy) p.occupancy = s.occupancy;
      if (s.days !== t.days_per_week) p.days_per_week = s.days;
      if (Object.keys(p).length) out.push({ type: "set_trip", params: { trip_id: t.id, ...p } });
    }
    if (sim.elec) out.push({ type: "scale_electricity", params: { fraction: -sim.elec / 100 } });
    if (sim.lpg) out.push({ type: "scale_fuel", params: { factor_id: "fuel_lpg", fraction: -sim.lpg / 100 } });
    if (sim.waste) out.push({ type: "scale_waste", params: { fraction: -sim.waste / 100 } });
    return out;
  }, [sim, base]);

  useEffect(() => {
    if (!sim) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => me.whatif({ changes, months: Number(months) }, ctrl.signal).then(setRes).catch((e: Error) => { if (e.name !== "AbortError") setErr(e.message); }), 200);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [changes, months, sim]);

  if (err) return <p role="alert" className="p-10 text-center text-warn">Could not run the simulation: {err}</p>;
  if (!base) return <div className="p-8"><div className="h-80 animate-pulse rounded-3xl bg-panel-2" /></div>;
  if (!base.has_data || !sim) return (
    <div className="mt-6"><Empty title="Nothing to simulate yet" action={<Link to="/inputs" className={btnGhost}>Add inputs</Link>}>The simulator changes your own months. Add a month of inputs first.</Empty></div>
  );

  const data = (res?.series ?? []).map((s) => ({ ...s, name: monthLabel(s.period) }));
  const setTrip = (id: string, patch: Partial<TripState>) => { setPreset(null); setSim({ ...sim, trips: { ...sim.trips, [id]: { ...sim.trips[id], ...patch } } }); };

  return (
    <div>
      <p className="mt-6 text-sm text-muted">Move the controls; every month is recomputed by the engine with your changes applied to a copy of your own data.</p>

      <div className="no-scrollbar -mx-4 mt-6 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Quick scenarios">
        {PRESETS.map((p) => (
          <button key={p.id} onClick={() => { setPreset(p.id); setSim(p.apply(initial(base), base)); }} aria-pressed={preset === p.id}
            className={`shrink-0 rounded-full px-4 py-2 text-sm transition ${preset === p.id ? "bg-cta text-cta-ink shadow-[var(--shadow-soft)]" : "bg-panel text-muted ring-1 ring-line hover:text-text"}`}>{p.label}</button>
        ))}
        <button onClick={() => { setPreset(null); setSim(initial(base)); }} className="shrink-0 rounded-full px-4 py-2 text-sm text-muted underline-offset-4 hover:underline">Reset</button>
      </div>

      <section className="hero grain relative mt-6 overflow-hidden rounded-[28px] p-6 sm:p-8" aria-label="Result">
        <div className="relative grid gap-6 sm:grid-cols-3">
          <div><p className="text-[12px] uppercase tracking-[0.2em] text-[#d4b67a]">CO₂e saved (estimate)</p>
            <p className="mt-2 font-serif text-5xl text-[#f6f0e1]"><CountUp value={res?.saved_kg ?? 0} format={(x) => kg(x)} /></p>
            <p className="mt-1 text-sm text-[#b9c6b8]">over {months} months</p></div>
          <div><p className="text-[12px] uppercase tracking-[0.2em] text-[#d4b67a]">Reduction</p>
            <p className="mt-2 font-serif text-5xl text-[#f6f0e1]"><CountUp value={(res?.saved_pct ?? 0) * 100} format={(x) => `${x.toFixed(1)}%`} /></p>
            <p className="mt-1 text-sm text-[#b9c6b8]">{kg(res?.baseline_kg ?? 0)} → {kg(res?.proposed_kg ?? 0)}</p></div>
          <div><p className="text-[12px] uppercase tracking-[0.2em] text-[#d4b67a]">Money saved</p>
            <p className="mt-2 font-serif text-5xl text-[#f6f0e1]"><CountUp value={res?.rupees_saved ?? 0} format={inr} /></p>
            <p className="mt-1 text-sm text-[#b9c6b8]">electricity and LPG only, placeholder prices</p></div>
        </div>
      </section>

      <section className="surface mt-5 rounded-[28px] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><Kicker>Over time</Kicker><h2 className="mt-1 font-serif text-2xl">Baseline vs proposed</h2></div>
          <Segmented label="Months" value={months} onChange={setMonths} size="sm" options={[{ value: "3", label: "3 mo" }, { value: "6", label: "6 mo" }, { value: "12", label: "12 mo" }]} />
        </div>
        <div className="mt-2 flex gap-5 text-xs text-muted" aria-hidden>
          <span className="flex items-center gap-2"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="var(--series-base)" strokeWidth="2" strokeDasharray="4 3" /></svg>Baseline (your months)</span>
          <span className="flex items-center gap-2"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="var(--series-prop)" strokeWidth="2.5" /></svg>Proposed</span>
        </div>
        <div className="mt-3 h-72" role="img" aria-label={`Monthly CO2e, baseline versus proposed, last ${months} months`}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="propFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--series-prop)" stopOpacity={0.28} /><stop offset="1" stopColor="var(--series-prop)" stopOpacity={0} /></linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="2 4" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "var(--color-muted)", fontSize: 12 }} />
              <YAxis tickLine={false} axisLine={false} width={44} tick={{ fill: "var(--color-muted)", fontSize: 12 }} tickFormatter={(v: number) => `${Math.round(v)}`} unit="" />
              <Tooltip cursor={{ stroke: "var(--color-muted)", strokeDasharray: "3 3" }}
                contentStyle={{ background: "var(--color-panel)", border: "1px solid var(--color-line)", borderRadius: 12, color: "var(--color-text)" }}
                formatter={(v, n) => [kg(Number(v)), n === "baseline_kg" ? "Baseline" : "Proposed"]} />
              <Area type="monotone" dataKey="proposed_kg" stroke="var(--series-prop)" strokeWidth={2.5} fill="url(#propFill)" animationDuration={700} dot={{ r: 3, fill: "var(--color-panel)", strokeWidth: 2 }} />
              <Line type="monotone" dataKey="baseline_kg" stroke="var(--series-base)" strokeWidth={2} strokeDasharray="5 4" dot={false} animationDuration={700} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-accent">Assumptions and table</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{res?.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          <table className="mt-3 w-full text-sm"><thead><tr className="text-left text-xs text-muted"><th className="font-normal">Month</th><th className="font-normal">Baseline</th><th className="font-normal">Proposed</th><th className="font-normal">Saved</th></tr></thead>
            <tbody>{data.map((s) => <tr key={s.period} className="border-t border-line"><td className="py-1.5">{s.name}</td><td className="tabular-nums">{kg(s.baseline_kg)}</td><td className="tabular-nums">{kg(s.proposed_kg)}</td><td className="tabular-nums">{pct(s.baseline_kg ? (s.baseline_kg - s.proposed_kg) / s.baseline_kg : 0)}</td></tr>)}</tbody></table>
        </details>
      </section>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <section className="surface rounded-[28px] p-5 sm:p-6">
          <Kicker>Travel · from your {base.trips_from}</Kicker>
          <div className="mt-4 space-y-6">
            {base.trips!.map((t) => {
              const s = sim.trips[t.id];
              return (
                <div key={t.id} className="rounded-2xl bg-panel-2/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{t.label}</p>
                    <select aria-label={`Mode for ${t.label}`} value={s.mode} onChange={(e) => setTrip(t.id, { mode: e.target.value, factor_id: MODE_DEFAULT[e.target.value].factor_id ?? "" })}
                      className="rounded-full border border-line bg-panel px-3 py-1 text-sm">
                      {Object.entries(MODE_DEFAULT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                    </select>
                  </div>
                  <div className="mt-3 space-y-4">
                    <Slider id={`${t.id}-km`} label="Distance each way" value={s.km} min={0} max={Math.max(30, t.one_way_km * 2)} step={0.5} onChange={(v) => setTrip(t.id, { km: v })} fmt={(v) => `${v} km`} />
                    <Slider id={`${t.id}-d`} label="Days per week" value={s.days} min={0} max={7} step={0.5} onChange={(v) => setTrip(t.id, { days: v })} fmt={(v) => `${v}`} />
                    {["car", "cab", "auto"].includes(s.mode) && <Slider id={`${t.id}-o`} label="People sharing" value={s.occupancy} min={1} max={4} step={1} onChange={(v) => setTrip(t.id, { occupancy: v })} fmt={(v) => `${v}`} />}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
        <section className="surface rounded-[28px] p-5 sm:p-6">
          <Kicker>Home energy and waste</Kicker>
          <div className="mt-4 space-y-7">
            <Slider id="elec" label={`Electricity (latest ${base.kwh} kWh/month)`} value={sim.elec} min={-50} max={30} step={5} onChange={(v) => { setPreset(null); setSim({ ...sim, elec: v }); }} fmt={(v) => `${v > 0 ? "+" : ""}${v}%`} />
            <Slider id="lpg" label={`Cooking gas (latest ${base.lpg_kg} kg LPG)`} value={sim.lpg} min={-50} max={30} step={5} onChange={(v) => { setPreset(null); setSim({ ...sim, lpg: v }); }} fmt={(v) => `${v > 0 ? "+" : ""}${v}%`} />
            <Slider id="waste" label={`Waste to landfill (latest ${base.waste_kg} kg)`} value={sim.waste} min={-80} max={30} step={5} onChange={(v) => { setPreset(null); setSim({ ...sim, waste: v }); }} fmt={(v) => `${v > 0 ? "+" : ""}${v}%`} />
            <p className="text-xs text-muted">These percentages are your own what-ifs, not measured savings. Appliance-level detail lives in Campus mode's simulator.</p>
          </div>
        </section>
      </div>
    </div>
  );
}
