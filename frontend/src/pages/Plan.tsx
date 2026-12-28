import { useEffect, useState } from "react";
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api";
import type { PlanResponse, ReconcileResponse } from "../types";
import { debounced, inr, kg, monthLabel, pct } from "../format";
import { SampleBanner } from "../components/Badges";
import { Card, NumField, PageHeader } from "../components/ui";
import { UnusualMonths } from "../components/AiBits";

const kwh = (x: number) => `${Math.round(x).toLocaleString("en-IN")} kWh`;

function BillCheck() {
  const [threshold, setThreshold] = useState(15);
  const [r, setR] = useState<ReconcileResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => debounced((s) => api.reconcile(threshold / 100, s).then(setR)
    .catch((e: Error) => { if (e.name !== "AbortError") setErr(e.message); })), [threshold]);
  if (err) return <p className="text-warn">Could not reconcile: {err}</p>;
  if (!r) return <p className="text-muted">Loading…</p>;
  const data = r.months.map((m) => ({ ...m, name: monthLabel(m.label) }));
  const flagged = r.months.filter((m) => m.flagged);

  return (
    <section className="mt-8">
      <h2 className="font-serif text-2xl">Bill check: predicted vs actual</h2>
      <p className="mt-1 text-sm text-muted">Bars = kWh on the bill (measured). Dashed line = predicted kWh per month. Outlined bars differ by more than the threshold.</p>
      <div className="mt-4 grid gap-4 md:grid-cols-[1fr_16rem]">
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 20 }}>
              <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: "var(--color-line)" }} tick={{ fill: "var(--color-muted)", fontSize: 11 }} interval={0} angle={-35} textAnchor="end" height={48} />
              <YAxis hide domain={[0, "dataMax"]} />
              <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} content={({ active, payload }) => active && payload?.length ? (
                <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs">
                  <p className="font-medium">{payload[0].payload.name}</p>
                  <p>Bill {kwh(payload[0].payload.actual_kwh)} · predicted {kwh(payload[0].payload.predicted_kwh)}</p>
                  <p className={payload[0].payload.flagged ? "text-warn" : "text-muted"}>Gap {payload[0].payload.gap_pct > 0 ? "+" : ""}{pct(payload[0].payload.gap_pct)}</p>
                </div>) : null} />
              <Bar dataKey="actual_kwh" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {data.map((m) => <Cell key={m.label} fill={m.flagged ? "transparent" : "var(--color-accent)"}
                  stroke={m.flagged ? "var(--color-warn)" : "none"} strokeWidth={2} />)}
              </Bar>
              <ReferenceLine y={r.months[0]?.predicted_kwh} stroke="var(--color-text)" strokeDasharray="5 4"
                label={{ value: "predicted", position: "insideTopRight", fill: "var(--color-muted)", fontSize: 11 }} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="space-y-3">
          <NumField label="Flag gaps above (%) · default 15%, not a standard" value={threshold} min={1} onChange={setThreshold} />
          <Card>
            <p className="text-xs uppercase tracking-wider text-muted">Whole period</p>
            <p className="mt-1 text-sm">Bills {kwh(r.annual.actual_kwh)} vs predicted {kwh(r.annual.predicted_kwh)}</p>
            <p className={`mt-1 text-sm ${r.annual.flagged ? "text-warn" : "text-accent"}`}>
              Gap {r.annual.gap_pct > 0 ? "+" : ""}{pct(r.annual.gap_pct)} {r.annual.flagged ? "· flagged" : "· within threshold"}
            </p>
          </Card>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">{r.note}</p>
      <UnusualMonths source="campus" />
      {flagged.length > 0 && (
        <ul className="mt-6 space-y-4">
          {flagged.map((m) => (
            <li key={m.label} className="rounded-xl border border-warn/40 p-4">
              <p className="text-sm"><span className="text-warn">! {monthLabel(m.label)}</span>: bill {kwh(m.actual_kwh)} is {pct(Math.abs(m.gap_pct))} {m.gap_kwh > 0 ? "above" : "below"} the prediction. Worth asking:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">{m.questions.map((q) => <li key={q}>{q}</li>)}</ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Planner() {
  const [target, setTarget] = useState(20);
  const [tariff, setTariff] = useState<number | null>(null);
  const [p, setP] = useState<PlanResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => debounced((s) => api.plan(target / 100, tariff, s).then((res) => { setP(res); setErr(null); })
    .catch((e: Error) => { if (e.name !== "AbortError") setErr(e.message); })), [target, tariff]);
  if (err) return <p className="text-warn">Could not plan: {err}</p>;
  if (!p) return <p className="text-muted">Loading…</p>;
  const chosen = new Set(p.steps.map((s) => s.action_id));

  return (
    <section className="mt-14">
      <h2 className="font-serif text-2xl">Reduction target planner</h2>
      <p className="mt-1 text-sm text-muted">Picks the cheapest actions per tonne first and recomputes them together after each pick.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <div className="flex justify-between text-sm"><label htmlFor="target">Target cut in campus CO2e</label><span className="text-accent tabular-nums">{target}%</span></div>
          <input id="target" type="range" min={1} max={60} value={target} onChange={(e) => setTarget(Number(e.target.value))}
            className="mt-2 w-full accent-[var(--color-accent)]" />
        </div>
        <NumField label="Campus electricity price ₹/kWh" step={0.5} flag="placeholder" value={tariff ?? p.default_tariff} onChange={setTariff} />
      </div>
      <Card className={`mt-4 ${p.reachable ? "border-accent/60" : "border-warn/60"}`}>
        <p className={`font-serif text-xl ${p.reachable ? "" : "text-warn"}`}>{p.message}</p>
        <p className="mt-1 text-sm text-muted">{kg(p.achieved_kg)} of {kg(p.baseline_kg)} per year.</p>
      </Card>
      {p.steps.length > 0 && (
        <ol className="mt-4 space-y-2">
          {p.steps.map((s, i) => (
            <li key={s.action_id} className="grid grid-cols-[1.5rem_1fr_auto] gap-3 text-sm">
              <span className="text-muted">{i + 1}</span>
              <span>{s.label}<span className="block text-xs text-muted">{inr(s.inr_per_tonne)} per tonne{s.inr_per_tonne < 0 ? " (saves money)" : ""}</span></span>
              <span className="text-right tabular-nums">{pct(s.combined_pct)}<span className="block text-xs text-muted">combined so far</span></span>
            </li>
          ))}
        </ol>
      )}
      <h3 className="mt-8 text-xs uppercase tracking-wider text-muted">Every campus action on its own</h3>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-xs">
          <thead className="text-muted"><tr><th className="py-2 font-normal">Action</th><th className="font-normal">Effort</th><th className="text-right font-normal">CO2e/yr</th><th className="text-right font-normal">₹/yr</th><th className="text-right font-normal">One-off</th><th className="text-right font-normal">₹/tonne</th></tr></thead>
          <tbody className="divide-y divide-line">
            {p.actions.map((a) => (
              <tr key={a.id} className={chosen.has(a.id) ? "" : "text-muted"}>
                <td className="py-2 pr-2">{chosen.has(a.id) ? "✓ " : ""}{a.label}</td><td>{a.effort}</td>
                <td className="text-right tabular-nums">{kg(a.co2_saved_kg_year)}</td>
                <td className="text-right tabular-nums">{inr(a.rupees_saved_year)}</td>
                <td className="text-right tabular-nums">{a.capex_inr ? inr(a.capex_inr) : "none"}</td>
                <td className="text-right tabular-nums">{inr(a.inr_per_tonne)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">
        All costs, savings shares and the tariff are unverified placeholders. No-cost electricity actions all score −(tariff ÷ grid factor) per tonne, so ties are broken by the bigger saving.
        Actions only touch electricity, so diesel and LPG (scope 1) set a floor on how far the campus can go.
      </p>
    </section>
  );
}

export default function Plan() {
  return (
    <>
      <SampleBanner edited={false} what="campus" />
      <main className="mx-auto max-w-5xl px-4 pb-24">
        <PageHeader kicker="Campus mode" title="Check the bill, plan the cut" />
        <BillCheck />
        <Planner />
      </main>
    </>
  );
}
