import { useCallback, useEffect, useState } from "react";
import { hub, type OrgOverviewData } from "../../api";
import { BudgetCard, Heatmap, ScopePillar, VBars } from "../../components/dash";
import { monthLabel } from "../../format";
import { Link } from "react-router-dom";
import { kg, pct } from "../../format";
import { SampleBanner } from "../../components/Badges";
import { ShareBar } from "../../components/ShareBar";
import { Card, PageHeader } from "../../components/ui";
import { Bars, Caveat, getJSON, ORG_CATEGORY, SCOPE_SHORT, type OrgFootprint, type OrgInfo } from "./shared";

interface TargetResp {
  progress: { baseline_kg: number; current_kg: number; target_pct: number; target_kg: number; reduction_pct: number; progress_pct: number; status: string; on_track: boolean; message: string };
  comparison: { by_facility: { id: string; name: string; a_kg: number; b_kg: number; change_kg: number }[] };
  target: OrgInfo["target"];
}

export default function OrgOverview() {
  const [info, setInfo] = useState<OrgInfo | null>(null);
  const [fp, setFp] = useState<OrgFootprint | null>(null);
  const [t, setT] = useState<TargetResp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ov, setOv] = useState<OrgOverviewData | null>(null);
  const refresh = useCallback(() => { hub.orgOverview().then(setOv).catch(() => undefined); }, []);
  useEffect(() => {
    refresh();
    Promise.all([getJSON<OrgInfo>("/api/org"), getJSON<OrgFootprint>("/api/org/footprint"), getJSON<TargetResp>("/api/org/target")])
      .then(([i, f, tt]) => { setInfo(i); setFp(f); setT(tt); }).catch((e: Error) => setErr(e.message));
  }, []);
  if (err) return <p className="p-8 text-center text-warn">Could not load the organization: {err}</p>;
  if (!info || !fp || !t) return <p className="p-8 text-center text-muted">Loading…</p>;
  const s = fp.summary;
  const p = t.progress;
  const barPct = Math.max(0, Math.min(1, p.progress_pct));

  return (
    <>
      {info.is_sample && <SampleBanner edited={false} what="organisation" />}
      <main className="px-4 pb-24 sm:px-8">
        <PageHeader kicker="Organization mode" title={info.name}>{fp.period.label} · {info.facilities.length} facilities · <Link to="/org/compare" className="text-accent underline">compare two facilities</Link></PageHeader>
        <Caveat text={fp.caveat} />

        {ov && (<>
          <div className="mt-6"><BudgetCard b={ov.budget} year={ov.year} /></div>
          <div className="mt-5 grid gap-5 lg:grid-cols-[17rem_1fr]">
            <ScopePillar total={s.total_kg} low={s.low} high={s.high} scopes={ov.scopes} label={`Last ${fp.months} months`} />
            <Heatmap title="CO₂e by facility, month by month" unit="kg CO₂e" note={ov.heatmap.note} updated={ov.heatmap.updated} onTick={refresh}
              rows={ov.heatmap.rows.map((r) => ({ name: r.name, values: r.kg }))} cols={ov.heatmap.months.map((m) => monthLabel(m).split(" ")[0])}
              now={ov.heatmap.months.indexOf(ov.heatmap.now_month)} />
          </div>
          <div className="mt-5"><VBars kicker="Facilities" title="CO₂e by facility" data={ov.facilities} /></div>
        </>)}

        <section className="mt-6 grid gap-4 md:grid-cols-3">
          <Card>
            <p className="text-xs uppercase tracking-wider text-muted">Total, {fp.months} months</p>
            <p className="mt-2 font-serif text-4xl">{kg(s.total_kg)}</p>
            <p className="mt-1 text-sm text-muted">CO2e · illustrative range {kg(s.low)} to {kg(s.high)}</p>
          </Card>
          <Card className="md:col-span-2">
            <p className="text-xs uppercase tracking-wider text-muted">Target: −{pct(p.target_pct)} vs {t.target?.baseline.label}</p>
            <p className={`mt-2 font-serif text-xl ${p.status === "increase" ? "text-warn" : ""}`}>{p.message}</p>
            <div className="mt-3 h-2 rounded-full bg-line" role="img" aria-label={`${pct(barPct)} of target`}>
              <div className="h-2 rounded-full bg-accent" style={{ width: `${barPct * 100}%` }} />
            </div>
            <p className="mt-2 text-xs text-muted">Baseline {kg(p.baseline_kg)} → now {kg(p.current_kg)}; target level {kg(p.target_kg)}.</p>
          </Card>
        </section>


        <section className="mt-10 grid gap-10 md:grid-cols-2">
          <div>
            <h2 className="font-serif text-2xl">By facility</h2>
            <div className="mt-4">
              <Bars fmt={kg} rows={fp.by_facility.map((f) => ({ key: f.id, label: `${f.name} · ${f.city}`, value: f.kg,
                sub: f.campus_id ? "linked to the campus: same numbers as Campus mode" : `${f.type}` }))} />
            </div>
            <ul className="mt-3 flex flex-wrap gap-3 text-sm">
              {fp.by_facility.map((f) => <li key={f.id}><Link to={`/org/facility/${f.id}`} className="text-accent underline">{f.name} →</Link></li>)}
            </ul>
          </div>
          <div>
            <h2 className="font-serif text-2xl">By scope</h2>
            <div className="mt-4"><Bars fmt={kg} rows={["1", "2", "3"].map((k) => ({ key: k, label: SCOPE_SHORT[k], value: fp.by_scope[k] ?? 0, sub: pct((fp.by_scope[k] ?? 0) / s.total_kg) }))} /></div>
          </div>
          <div>
            <h2 className="font-serif text-2xl">By category</h2>
            <div className="mt-4"><Bars fmt={kg} rows={s.by_category.map((c) => ({ key: c.category, label: ORG_CATEGORY[c.category] ?? c.category, value: c.kg, sub: pct(c.share) }))} /></div>
          </div>
          <div>
            <h2 className="font-serif text-2xl">Top contributors</h2>
            <ol className="mt-4 space-y-2 text-sm">
              {fp.top_contributors.map((c, i) => (
                <li key={c.label} className="flex justify-between gap-3"><span><span className="text-muted">{i + 1}.</span> {c.label} <span className="text-xs text-muted">scope {c.scope}</span></span><span className="tabular-nums">{kg(c.kg)}</span></li>
              ))}
            </ol>
          </div>
        </section>

        <section className="mt-10">
          <h2 className="font-serif text-2xl">Year on year</h2>
          <table className="mt-3 w-full text-sm">
            <thead className="text-xs text-muted"><tr className="border-b border-line"><th className="py-2 text-left font-normal">Facility</th><th className="text-right font-normal">{t.target?.baseline.label}</th><th className="text-right font-normal">{t.target?.current.label}</th><th className="text-right font-normal">Change</th></tr></thead>
            <tbody className="divide-y divide-line">
              {t.comparison.by_facility.map((r) => (
                <tr key={r.id}><td className="py-2">{r.name}</td><td className="text-right tabular-nums">{kg(r.a_kg)}</td><td className="text-right tabular-nums">{kg(r.b_kg)}</td>
                  <td className={`text-right tabular-nums ${r.change_kg > 0 ? "text-warn" : ""}`}>{r.change_kg > 0 ? "+" : r.change_kg < 0 ? "−" : ""}{kg(Math.abs(r.change_kg))}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">The training campus has no monthly history (its prediction is annual), so it shows no change.</p>
        </section>
        <section className="mt-12 rounded-xl border border-line px-4 py-3">
          <p className="mb-2 text-xs text-muted">How solid are these numbers? Share of CO2e by input type (commuting and catalog wattages are assumed).</p>
          <ShareBar share={s.provenance_share} />
        </section>
      </main>
    </>
  );
}
