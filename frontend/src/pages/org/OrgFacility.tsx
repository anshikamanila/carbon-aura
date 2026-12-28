import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EmissionLine, RankedAction, Summary } from "../../types";
import { inr, kg, monthLabel, pct } from "../../format";
import { ProvenanceBadge, QualityFlag, SampleBanner } from "../../components/Badges";
import { DetailPanel, type Detail } from "../../components/DetailPanel";
import { Card, PageHeader } from "../../components/ui";
import { Bars, Caveat, getJSON, ORG_CATEGORY, SCOPE_SHORT } from "./shared";

interface FacilityResp {
  facility: { id: string; name: string; city: string; type: string; campus_id: string | null };
  commute: { headcount: number; working_days_per_month: number; note: string; modes: { label: string; share: number; avg_one_way_km: number }[] } | null;
  period: { start: string; end: string; label: string }; summary: Summary; by_scope: Record<string, number>;
  monthly: ({ period: string } & Record<string, number | string>)[];
  lines: { facility_id: string; period: string; line: EmissionLine }[]; caveat: string;
  actions?: { basis: string; ranked: RankedAction[] };
  campus?: { reconcile: { annual: { gap_pct: number; flagged: boolean }; months: { flagged: boolean }[] }; plan_20: { message: string } };
}

export default function OrgFacility() {
  const { id } = useParams();
  const [d, setD] = useState<FacilityResp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  useEffect(() => { getJSON<FacilityResp>(`/api/org/facility/${id}`).then(setD).catch((e: Error) => setErr(e.message)); }, [id]);

  // One row per activity: total over the period; the formula shown is the latest month's line.
  const activities = useMemo(() => {
    const m = new Map<string, { label: string; kg: number; latest: EmissionLine; period: string }>();
    for (const l of d?.lines ?? []) {
      const cur = m.get(l.line.label);
      if (!cur) m.set(l.line.label, { label: l.line.label, kg: l.line.kg, latest: l.line, period: l.period });
      else { cur.kg += l.line.kg; if (l.period > cur.period) { cur.latest = l.line; cur.period = l.period; } }
    }
    return [...m.values()].sort((a, b) => b.kg - a.kg);
  }, [d]);

  if (err) return <p className="p-8 text-center text-warn">Could not load the facility: {err}</p>;
  if (!d) return <p className="p-8 text-center text-muted">Loading…</p>;
  const months = d.monthly.map((r) => ({ name: monthLabel(r.period), total: Object.entries(r).filter(([k]) => k !== "period").reduce((s, [, v]) => s + Number(v), 0) }));
  const months2 = months.map((m) => ({ ...m, text: kg(m.total) }));

  return (
    <>
      <SampleBanner edited={false} what="organisation" />
      <main className="mx-auto max-w-5xl px-4 pb-24">
        <PageHeader kicker={`Facility · ${d.facility.city} · ${d.facility.type}`} title={d.facility.name}>
          {d.period.label} · <Link to="/org" className="text-accent underline">back to the organisation</Link>
        </PageHeader>
        <Caveat text={d.caveat} />
        <section className="mt-6 grid gap-4 md:grid-cols-[1fr_1.4fr]">
          <Card>
            <p className="text-xs uppercase tracking-wider text-muted">Total</p>
            <p className="mt-2 font-serif text-4xl">{kg(d.summary.total_kg)}</p>
            <p className="mt-1 text-sm text-muted">CO2e · range {kg(d.summary.low)} to {kg(d.summary.high)}</p>
          </Card>
          <Card><Bars fmt={kg} rows={["1", "2", "3"].map((k) => ({ key: k, label: SCOPE_SHORT[k], value: d.by_scope[k] ?? 0 }))} /></Card>
        </section>

        {d.facility.campus_id && d.campus && (
          <Card className="mt-6">
            <p className="text-sm">This facility is the campus in <Link to="/campus" className="text-accent underline">Campus mode</Link>: drill down to rooms there.</p>
            <p className="mt-2 text-xs text-muted">Bill check (reused): whole-year gap {pct(d.campus.reconcile.annual.gap_pct)}, {d.campus.reconcile.months.filter((m) => m.flagged).length} months flagged. Planner (reused) at 20%: {d.campus.plan_20.message}</p>
          </Card>
        )}

        {months.length > 0 && (
          <section className="mt-10">
            <h2 className="font-serif text-2xl">Month by month</h2>
            <div className="mt-4 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={months2} margin={{ top: 20, right: 8, bottom: 0, left: 0 }}>
                  <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: "var(--color-line)" }} tick={{ fill: "var(--color-muted)", fontSize: 10 }} interval={1} />
                  <YAxis hide />
                  <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} formatter={(v) => kg(Number(v))} contentStyle={{ background: "var(--color-panel)", border: "1px solid var(--color-line)", fontSize: 12 }} />
                  <Bar dataKey="total" name="CO2e" fill="var(--color-accent)" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                    <LabelList dataKey="text" position="top" fill="var(--color-muted)" fontSize={9} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        <section className="mt-10 grid gap-10 md:grid-cols-2">
          <div>
            <h2 className="font-serif text-2xl">Every activity</h2>
            <p className="mt-1 text-xs text-muted">Totals over the period. Tap a figure for the latest month's formula and source.</p>
            <ul className="mt-3 divide-y divide-line border-y border-line">
              {activities.slice(0, 14).map((a) => (
                <li key={a.label} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{a.label.replace(`${d.facility.name}: `, "")}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5"><ProvenanceBadge p={a.latest.provenance} /><QualityFlag q={a.latest.factor.quality} />
                      <span className="text-[11px] text-muted">scope {a.latest.scope} · {ORG_CATEGORY[a.latest.category] ?? a.latest.category}</span></div>
                  </div>
                  <button onClick={() => setDetail({ kind: "line", line: a.latest })} className="shrink-0 tabular-nums underline decoration-line underline-offset-4 hover:decoration-accent">{kg(a.kg)}</button>
                </li>
              ))}
            </ul>
            {activities.length > 14 && <p className="mt-2 text-xs text-muted">+ {activities.length - 14} smaller lines (see CSV).</p>}
          </div>
          <div>
            {d.commute && (
              <>
                <h2 className="font-serif text-2xl">Commuting assumptions</h2>
                <p className="mt-1 text-xs text-muted">{d.commute.headcount} staff × {d.commute.working_days_per_month} working days. {d.commute.note}</p>
                <ul className="mt-2 space-y-1 text-sm">{d.commute.modes.map((m) => <li key={m.label}>{m.label}: {pct(m.share)} · {m.avg_one_way_km} km one way <span className="text-[11px] text-muted">(assumed)</span></li>)}</ul>
              </>
            )}
            {d.actions && (
              <>
                <h2 className="mt-8 font-serif text-2xl">Actions for this office</h2>
                <p className="mt-1 text-xs text-muted">Ranked by the same engine as personal actions; {d.actions.basis}. Savings and costs are placeholders.</p>
                <ul className="mt-3 divide-y divide-line border-y border-line text-sm">
                  {d.actions.ranked.map((a) => (
                    <li key={a.id} className="py-2">{a.label}<span className="block text-xs text-muted">{kg(a.co2_saved_kg_year)} CO2e/yr · {a.rupees_saved_year === null ? "₹ not estimated" : `${inr(a.rupees_saved_year)}/yr`} · {a.effort}{a.inr_per_tonne !== null ? ` · ${inr(a.inr_per_tonne)}/t` : ""}</span></li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>
      </main>
      <DetailPanel detail={detail} onClose={() => setDetail(null)} />
    </>
  );
}
