import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, hub, transport, type CampusOverviewData } from "../../api";
import { BudgetCard, Heatmap, ScopePillar, VBars } from "../../components/dash";
import { useAuth } from "../../auth";
import { Icon } from "../../components/Icon";
import { Kicker, PageTitle } from "../../components/kit";
import { kg, monthLabel, pct } from "../../format";
import type { CampusPrediction, ReconcileResponse, TransportView } from "../../types";

interface Anomaly { period: string; value: number; flagged: boolean; method: string; message: string }

const tip = { background: "var(--color-panel)", border: "1px solid var(--color-line)", borderRadius: 12, color: "var(--color-text)" };

export default function CampusOverview() {
  const { user } = useAuth();
  const m = user?.memberships.campus;
  const [p, setP] = useState<CampusPrediction | null>(null);
  const [rec, setRec] = useState<ReconcileResponse | null>(null);
  const [tr, setTr] = useState<TransportView | null>(null);
  const [an, setAn] = useState<Anomaly[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ov, setOv] = useState<CampusOverviewData | null>(null);
  const refresh = useCallback(() => { hub.campusOverview().then(setOv).catch(() => undefined); }, []);

  useEffect(() => {
    refresh();
    api.predict().then(setP).catch((e: Error) => setErr(e.message));
    api.reconcile(0.15).then(setRec).catch(() => undefined);
    transport.get("campus").then(setTr).catch(() => undefined);
    fetch("/api/ai/anomaly?source=campus").then((r) => (r.ok ? r.json() : null)).then((x) => x && setAn(x.checks)).catch(() => undefined);
  }, []);

  if (err) return <p role="alert" className="p-10 text-center text-warn">Could not load the campus: {err}</p>;
  if (!p) return <div className="space-y-4 p-8"><div className="h-60 animate-pulse rounded-[28px] bg-panel-2" /><div className="h-72 animate-pulse rounded-[28px] bg-panel-2" /></div>;

  const monthly = (rec?.months ?? []).map((x) => ({ name: monthLabel(x.label), predicted: x.predicted_kwh, actual: x.actual_kwh, flagged: x.flagged }));
  const flagged = an.filter((a) => a.flagged);
  const ps = p.summary.provenance_share;
  const monthTransport = tr?.result.total_kg ?? 0;

  return (
    <main className="px-4 pb-24 sm:px-8">
      {m?.is_sample && <p role="note" className="mt-4 rounded-full bg-warn/10 px-4 py-1.5 text-center text-xs tracking-wide text-warn">SAMPLE DATA: a fictional campus with made-up inventory, bills and routes.</p>}
      <PageTitle kicker="Campus dashboard" title={m?.institution_name ?? "Campus"}>Energy and emissions predicted bottom-up from every room's equipment and schedule, checked against the electricity bills.</PageTitle>

      {ov ? (<>
        <div className="mt-6"><BudgetCard b={ov.budget} year={ov.year} canEdit={m?.role === "admin"} onEditGoal={() => {
          const v = prompt("Goal for this year in tonnes CO2e (empty = back to the default)", (ov.budget.goal_kg / 1000).toFixed(1));
          if (v === null) return;
          hub.setGoal(v.trim() ? Number(v) * 1000 : null).then(refresh);
        }} /></div>
        <div className="mt-5 grid gap-5 lg:grid-cols-[17rem_1fr]">
          <ScopePillar total={p.summary.total_kg} low={p.summary.low} high={p.summary.high} scopes={ov.scopes} label="Predicted per year" note={ov.scope3_note} />
          <Heatmap title={`Power by building, ${ov.heatmap.weekday}`} unit="kW" note={ov.heatmap.note} updated={ov.heatmap.updated} onTick={refresh}
            rows={ov.heatmap.rows.map((r) => ({ name: r.name, values: r.kw }))} cols={ov.heatmap.hours.map((h) => String(h).padStart(2, "0"))} now={ov.heatmap.now_hour} />
        </div>
        <div className="mt-5"><VBars kicker="Buildings" title="Where the energy goes (per year)" data={ov.buildings} /></div>
      </>) : <div className="mt-6 h-80 animate-pulse rounded-[28px] bg-panel-2" />}

      <section className="surface mt-5 rounded-[28px] p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><Kicker>Electricity</Kicker><h2 className="mt-1 font-serif text-2xl">Predicted vs measured, month by month</h2></div>
          <Link to="/campus/bills" className="text-sm text-accent">Bills →</Link></div>
        <div className="mt-2 flex gap-5 text-xs text-muted" aria-hidden>
          <span className="flex items-center gap-2"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="var(--series-base)" strokeWidth="2" strokeDasharray="4 3" /></svg>Predicted (year ÷ 12)</span>
          <span className="flex items-center gap-2"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="var(--series-prop)" strokeWidth="2.5" /></svg>Measured (bills)</span>
        </div>
        <div className="mt-3 h-64" role="img" aria-label="Monthly kWh: predicted versus billed">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={monthly} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="2 4" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "var(--color-muted)", fontSize: 11 }} />
              <YAxis tickLine={false} axisLine={false} width={52} tick={{ fill: "var(--color-muted)", fontSize: 11 }} tickFormatter={(v: number) => `${Math.round(v / 1000)}k`} />
              <Tooltip contentStyle={tip} formatter={(v, n) => [`${Math.round(Number(v)).toLocaleString("en-IN")} kWh`, n === "predicted" ? "Predicted" : "Measured"]} />
              <Line type="monotone" dataKey="predicted" stroke="var(--series-base)" strokeWidth={2} strokeDasharray="5 4" dot={false} />
              <Line type="monotone" dataKey="actual" stroke="var(--series-prop)" strokeWidth={2.5}
                dot={(props: { cx?: number; cy?: number; payload?: { flagged: boolean }; index?: number }) => (
                  <circle key={props.index} cx={props.cx} cy={props.cy} r={props.payload?.flagged ? 5 : 3} fill={props.payload?.flagged ? "var(--color-warn)" : "var(--color-panel)"} stroke={props.payload?.flagged ? "var(--color-warn)" : "var(--series-prop)"} strokeWidth={2} />)} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl bg-panel-2/60 p-4 text-sm">
            <p className="font-medium">Anomaly flags</p>
            {flagged.length ? <ul className="mt-2 space-y-1 text-muted">{flagged.map((a) => <li key={a.period}><span className="text-warn">●</span> {monthLabel(a.period)}: {a.message}</li>)}</ul>
              : <p className="mt-1 text-muted">No unusual months: every bill is within ±25% of the same month last year (or a robust z of 3.5). Statistics, not AI.</p>}
          </div>
          <div className="rounded-2xl bg-panel-2/60 p-4 text-sm">
            <p className="font-medium">Larger dots</p>
            <p className="mt-1 text-muted">Months where the bill and the prediction differ by more than the 15% default. That spreads the year evenly, so seasonal months stand out; the whole-year check is the fairer one.</p>
          </div>
        </div>
      </section>

      <div className="mt-5 grid gap-5 sm:grid-cols-3">
        <Link to="/campus/transport" className="surface group rounded-[28px] p-5 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name="bus" /></span>
          <p className="mt-4 font-serif text-xl">Transport</p>
          <p className="mt-1 text-sm text-muted">{tr ? `${kg(monthTransport)} a month: ${tr.result.routes.length} bus routes plus aggregated student commuting` : "Bus routes and commuting"}</p>
        </Link>
        <Link to="/campus/simulator" className="surface group rounded-[28px] p-5 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name="sliders" /></span>
          <p className="mt-4 font-serif text-xl">Simulations</p><p className="mt-1 text-sm text-muted">Change equipment counts and operating hours; every room is recomputed.</p>
        </Link>
        <Link to="/campus/report" className="surface group rounded-[28px] p-5 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name="file" /></span>
          <p className="mt-4 font-serif text-xl">Reports</p><p className="mt-1 text-sm text-muted">A printable report and a CSV of every line with its formula and source.</p>
        </Link>
      </div>
        <section className="surface mt-10 rounded-[28px] p-5 opacity-90 sm:p-6">
          <Kicker>Data quality</Kicker><h2 className="mt-1 font-serif text-2xl">How sure are we?</h2>
          <div className="mt-5 flex h-3 overflow-hidden rounded-full" aria-hidden>
            {(["measured", "entered", "assumed"] as const).map((k) => ps[k] > 0 && <span key={k} className={`prov-bg-${k}`} style={{ width: `${ps[k] * 100}%` }} />)}
          </div>
          <ul className="mt-3 space-y-1.5 text-sm">
            {(["measured", "entered", "assumed"] as const).map((k) => (
              <li key={k} className="flex items-center justify-between"><span className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full prov-dot-${k}`} />{k === "assumed" ? "Assumed (catalog wattage)" : k === "measured" ? "Measured" : "Entered"}</span><span className="tabular-nums text-muted">{pct(ps[k])}</span></li>
            ))}
          </ul>
          {rec && (
            <div className="mt-6 rounded-2xl bg-panel-2/60 p-4">
              <p className="text-sm font-medium">Prediction vs bills (whole year)</p>
              <p className="mt-1 font-serif text-2xl">{pct(Math.abs(rec.annual.actual_kwh - rec.annual.predicted_kwh) / (rec.annual.predicted_kwh || 1))} {rec.annual.actual_kwh >= rec.annual.predicted_kwh ? "more billed than predicted" : "less billed than predicted"}</p>
              <p className="text-xs text-muted">{Math.round(rec.annual.predicted_kwh).toLocaleString("en-IN")} kWh predicted vs {Math.round(rec.annual.actual_kwh).toLocaleString("en-IN")} kWh billed{rec.annual.flagged ? " · above the 15% default threshold" : " · within the 15% default threshold"}</p>
            </div>
          )}
        </section>
    </main>
  );
}
