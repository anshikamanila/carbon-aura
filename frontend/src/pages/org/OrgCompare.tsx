import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { kg, pct } from "../../format";
import { SampleBanner } from "../../components/Badges";
import { Card, PageHeader } from "../../components/ui";
import { Caveat, getJSON, ORG_CATEGORY, SCOPE_SHORT, type FacilityTotal, type OrgInfo } from "./shared";

type Fac = FacilityTotal & { headcount: number | null; kg_per_head: number | null };
const COLORS = ["var(--ramp-1)", "var(--ramp-3)"];   // validated brass ramp ends; always with labels

function Pair({ label, a, b, max }: { label: string; a: number; b: number; max: number }) {
  return (
    <li>
      <p className="text-sm">{label}</p>
      {[a, b].map((v, i) => (
        <div key={i} className="mt-1 flex items-center gap-2">
          <div className="h-2 flex-1 rounded-full bg-line"><div className="h-2 rounded-full" style={{ width: `${(v / max) * 100}%`, background: COLORS[i] }} /></div>
          <span className="w-20 text-right text-xs tabular-nums">{kg(v)}</span>
        </div>
      ))}
    </li>
  );
}

export default function OrgCompare() {
  const [info, setInfo] = useState<OrgInfo | null>(null);
  const [a, setA] = useState("pune");
  const [b, setB] = useState("blr");
  const [d, setD] = useState<{ facilities: Fac[]; caveat: string; period: { label: string } } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { getJSON<OrgInfo>("/api/org").then(setInfo).catch((e: Error) => setErr(e.message)); }, []);
  useEffect(() => { getJSON<typeof d>(`/api/org/compare-facilities?a=${a}&b=${b}`).then(setD).catch((e: Error) => setErr(e.message)); }, [a, b]);
  if (err) return <p className="p-8 text-center text-warn">Could not compare: {err}</p>;
  if (!info || !d) return <p className="p-8 text-center text-muted">Loading…</p>;
  const [fa, fb] = d.facilities;
  const cats = [...new Set([...Object.keys(fa.by_category), ...Object.keys(fb.by_category)])];
  const max = Math.max(...cats.map((c) => Math.max(fa.by_category[c] ?? 0, fb.by_category[c] ?? 0)), ...["1", "2", "3"].map((s) => Math.max(fa.by_scope[s] ?? 0, fb.by_scope[s] ?? 0)), 1);
  const sel = "w-full rounded-md border border-line bg-ink px-3 py-2 text-sm";

  return (
    <>
      {info.is_sample && <SampleBanner edited={false} what="organisation" />}
      <main className="mx-auto max-w-5xl px-4 pb-24">
        <PageHeader kicker="Organization mode" title="Compare two facilities">{d.period.label} · <Link to="/org" className="text-accent underline">overview</Link></PageHeader>
        <div className="mt-6 grid grid-cols-2 gap-3">
          {[[a, setA], [b, setB]].map(([v, set], i) => (
            <label key={i} className="block">
              <span className="mb-1 flex items-center gap-1.5 text-xs text-muted"><span className="h-2 w-2 rounded-full" style={{ background: COLORS[i] }} />Facility {i + 1}</span>
              <select className={sel} value={v as string} onChange={(e) => (set as (x: string) => void)(e.target.value)}>
                {info.facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </label>
          ))}
        </div>
        <section className="mt-6 grid grid-cols-2 gap-3">
          {[fa, fb].map((f, i) => (
            <Card key={i}>
              <p className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted"><span className="h-2 w-2 rounded-full" style={{ background: COLORS[i] }} />{f.name}</p>
              <p className="mt-2 font-serif text-3xl">{kg(f.kg)}</p>
              <p className="text-xs text-muted">range {kg(f.low)} to {kg(f.high)}</p>
              <p className="mt-2 text-sm">{f.kg_per_head ? `${kg(f.kg_per_head)} per employee (${f.headcount} staff)` : "no headcount (campus)"}</p>
            </Card>
          ))}
        </section>
        <section className="mt-8 grid gap-10 md:grid-cols-2">
          <div>
            <h2 className="font-serif text-2xl">By scope</h2>
            <ul className="mt-4 space-y-4">{["1", "2", "3"].map((s) => <Pair key={s} label={SCOPE_SHORT[s]} a={fa.by_scope[s] ?? 0} b={fb.by_scope[s] ?? 0} max={max} />)}</ul>
          </div>
          <div>
            <h2 className="font-serif text-2xl">By category</h2>
            <ul className="mt-4 space-y-4">{cats.map((c) => <Pair key={c} label={ORG_CATEGORY[c] ?? c} a={fa.by_category[c] ?? 0} b={fb.by_category[c] ?? 0} max={max} />)}</ul>
          </div>
        </section>
        <p className="mt-6 text-xs text-muted">Electricity share: {fa.name} {pct((fa.by_scope["2"] ?? 0) / fa.kg)}, {fb.name} {pct((fb.by_scope["2"] ?? 0) / fb.kg)}. Per-employee figures use the commuting headcount.</p>
        <Caveat text={d.caveat} />
      </main>
    </>
  );
}
