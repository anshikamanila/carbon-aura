import { useEffect, useState } from "react";
import { Bar, BarChart, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api";
import type { HistoryResponse } from "../types";
import { CATEGORY_LABEL, kg, monthLabel, pct } from "../format";
import { SampleBanner } from "../components/Badges";
import { Card, PageHeader, Toggle } from "../components/ui";
import { UnusualMonths } from "../components/AiBits";

const BEFORE = "var(--ramp-3)";
const AFTER = "var(--ramp-1)";

export default function History() {
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [h, setH] = useState<HistoryResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { api.history(verifiedOnly).then(setH).catch((e: Error) => setErr(e.message)); }, [verifiedOnly]);

  if (err) return <p className="p-8 text-center text-warn">Could not load history: {err}</p>;
  if (!h) return <p className="p-8 text-center text-muted">Loading…</p>;

  const ba = h.before_after;
  const months = h.months.map((m) => ({ ...m, name: monthLabel(m.period), label: kg(m.total_kg) }));
  const markerMonth = ba ? monthLabel(ba.split_period) : null;
  const cats = ba ? [...new Set([...Object.keys(ba.before.avg_by_category), ...Object.keys(ba.after.avg_by_category)])]
    .map((c) => ({ name: CATEGORY_LABEL[c] ?? c, before: ba.before.avg_by_category[c] ?? 0, after: ba.after.avg_by_category[c] ?? 0 }))
    .sort((a, b) => b.before - a.before) : [];

  return (
    <>
      {h.profile.is_sample && <SampleBanner edited={false} />}
      <main className="mx-auto max-w-3xl px-4 pb-24">
        <PageHeader kicker="Progress" title="Month by month" />
        <div className="mt-6">
          <Toggle on={!verifiedOnly} onChange={(v) => setVerifiedOnly(!v)} label="Include unverified items"
            hint="Metro and waste factors are not from official Indian sources yet." />
        </div>

        <section className="mt-8">
          <h2 className="font-serif text-2xl">Monthly total</h2>
          <p className="mt-1 text-sm text-muted">
            kg CO2e per month. Darker bars are before, lighter bars after; the dashed line marks when actions started
            {h.markers.length > 0 && `: ${h.markers.map((m) => m.label).join(", ")}`}.
          </p>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months} margin={{ top: 24, right: 8, bottom: 0, left: 0 }}>
                <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: "var(--color-line)" }} tick={{ fill: "var(--color-muted)", fontSize: 12 }} />
                <YAxis hide />
                <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }}
                  content={({ active, payload }) => active && payload?.length ? (
                    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs">
                      <p className="font-medium">{payload[0].payload.name}: {kg(payload[0].payload.total_kg)}</p>
                      <p className="text-muted">range {kg(payload[0].payload.low)} to {kg(payload[0].payload.high)} (illustrative)</p>
                    </div>) : null} />
                <Bar dataKey="total_kg" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {months.map((m) => <Cell key={m.period} fill={ba && m.period < ba.split_period ? BEFORE : AFTER} />)}
                  <LabelList dataKey="label" position="top" fill="var(--color-text)" fontSize={11} />
                </Bar>
                {markerMonth && (
                  <ReferenceLine x={markerMonth} position="start" stroke="var(--color-warn)" strokeDasharray="4 3"
                    label={{ value: "actions start", position: "insideTopLeft", fill: "var(--color-warn)", fontSize: 11, dy: -20 }} />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <UnusualMonths source="personal" />

        {ba && (
          <section className="mt-12">
            <h2 className="font-serif text-2xl">Before vs after</h2>
            <p className="mt-1 text-sm text-muted">Average month before {monthLabel(ba.split_period)} vs from {monthLabel(ba.split_period)} on.</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Card>
                <p className="text-xs uppercase tracking-wider text-muted"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: BEFORE }} />Before</p>
                <p className="mt-1 font-serif text-3xl">{kg(ba.before.avg_kg)}</p>
                <p className="text-xs text-muted">{ba.before.months.map(monthLabel).join(", ")}</p>
              </Card>
              <Card>
                <p className="text-xs uppercase tracking-wider text-muted"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: AFTER }} />After</p>
                <p className="mt-1 font-serif text-3xl">{kg(ba.after.avg_kg)}</p>
                <p className="text-xs text-muted">{ba.after.months.map(monthLabel).join(", ")}</p>
              </Card>
            </div>
            <p className="mt-4 text-sm">
              Change: <span className="text-accent">{ba.change_kg <= 0 ? "−" : "+"}{kg(Math.abs(ba.change_kg))} per month ({pct(Math.abs(ba.change_pct))} {ba.change_kg <= 0 ? "lower" : "higher"})</span>
            </p>
            <p className="mt-1 text-xs text-muted">{ba.note}</p>
            <div className="mt-6" style={{ height: cats.length * 64 + 20 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={cats} layout="vertical" margin={{ top: 0, right: 64, bottom: 0, left: 0 }} barGap={2}>
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="name" width={110} tickLine={false} axisLine={false} tick={{ fill: "var(--color-muted)", fontSize: 13 }} />
                  <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} formatter={(v) => kg(Number(v))}
                    contentStyle={{ background: "var(--color-panel)", border: "1px solid var(--color-line)", fontSize: 12 }} />
                  <Bar dataKey="before" name="Before" fill={BEFORE} radius={4} isAnimationActive={false}>
                    <LabelList dataKey="before" position="right" formatter={(v) => kg(Number(v))} fill="var(--color-muted)" fontSize={11} />
                  </Bar>
                  <Bar dataKey="after" name="After" fill={AFTER} radius={4} isAnimationActive={false}>
                    <LabelList dataKey="after" position="right" formatter={(v) => kg(Number(v))} fill="var(--color-text)" fontSize={11} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
