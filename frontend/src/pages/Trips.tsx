import { useEffect, useState } from "react";
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api";
import type { TripModeResult } from "../types";
import { debounced, kg } from "../format";
import { DetailPanel, type Detail } from "../components/DetailPanel";
import { NumField, PageHeader } from "../components/ui";

type Per = "per_trip" | "per_day" | "per_month" | "per_year";
const PERS: { key: Per; label: string }[] = [
  { key: "per_trip", label: "One way" }, { key: "per_day", label: "Per day" },
  { key: "per_month", label: "Per month" }, { key: "per_year", label: "Per year" },
];

export default function Trips() {
  const [q, setQ] = useState({ distance_km: 12, occupancy: 1, days_per_week: 5 });
  const [per, setPer] = useState<Per>("per_month");
  const [res, setRes] = useState<{ results: TripModeResult[]; notes: string[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);

  useEffect(() => debounced((signal) => api.trips(q, signal).then((r) => { setRes(r); setErr(null); })
    .catch((e: Error) => { if (e.name !== "AbortError") setErr(e.message); })), [q]);

  const data = res?.results.map((r) => ({
    ...r, value: r[per], text: kg(r[per]), unverified: r.line.factor.quality === "unverified",
  })) ?? [];

  return (
    <main className="mx-auto max-w-3xl px-4 pb-24">
      <PageHeader kicker="Trip what-if" title="Same trip, different ways">
        How much CO2e one regular journey makes by cab, auto, two-wheeler, bus or metro.
      </PageHeader>
      <div className="mt-6 grid grid-cols-3 gap-3">
        <NumField label="One-way km" step={0.5} value={q.distance_km} onChange={(v) => setQ({ ...q, distance_km: v })} />
        <NumField label="Days / week" step={0.5} value={q.days_per_week} onChange={(v) => setQ({ ...q, days_per_week: Math.min(v, 7) })} />
        <NumField label="People sharing" min={1} value={q.occupancy} onChange={(v) => setQ({ ...q, occupancy: Math.max(v, 1) })} />
      </div>
      <div role="tablist" className="mt-6 flex gap-2 overflow-x-auto">
        {PERS.map((p) => (
          <button key={p.key} role="tab" aria-selected={per === p.key} onClick={() => setPer(p.key)}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-sm ${per === p.key ? "border-accent text-accent" : "border-line text-muted"}`}>
            {p.label}
          </button>
        ))}
      </div>
      {err && <p role="alert" className="mt-4 text-sm text-warn">Could not compare: {err}</p>}
      <div className="mt-6" style={{ height: data.length * 56 + 16 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 72, bottom: 0, left: 0 }} barCategoryGap={14}>
            <defs>
              <pattern id="hatch-t" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="var(--color-accent)" opacity="0.25" />
                <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-accent)" strokeWidth="2" />
              </pattern>
            </defs>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="label" width={150} tickLine={false} axisLine={false} tick={{ fill: "var(--color-muted)", fontSize: 12 }} />
            <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} formatter={(v) => kg(Number(v))}
              contentStyle={{ background: "var(--color-panel)", border: "1px solid var(--color-line)", fontSize: 12 }} />
            <Bar dataKey="value" name="CO2e" radius={4} isAnimationActive={false} className="cursor-pointer"
              onClick={(d) => setDetail({ kind: "line", line: (d as unknown as { payload: TripModeResult }).payload.line })}>
              {data.map((d) => <Cell key={d.factor_id} fill={d.unverified ? "url(#hatch-t)" : "var(--color-accent)"} />)}
              <LabelList dataKey="text" position="right" fill="var(--color-text)" fontSize={12} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs text-muted">Hatched = unverified factor (metro). Tap a bar for the one-way formula and source.</p>
      <ul className="mt-6 space-y-1 text-xs text-muted">{res?.notes.map((n) => <li key={n}>· {n}</li>)}</ul>
      <DetailPanel detail={detail} onClose={() => setDetail(null)} />
    </main>
  );
}
