import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import type { EmissionLine, PlanResponse, RankedAction, Summary } from "../types";
import { CATEGORY_LABEL, inr, kg, monthLabel, pct } from "../format";

interface Placeholder { group: string; name: string; value: string | number; note: string }
interface ReportData {
  is_sample: boolean;
  campus: null | { name: string; year_label: string; kwh: number; summary: Summary; by_scope: Record<string, number>;
    rooms: { name: string; type: string; kwh: number; kg: number; low: number; high: number }[]; site_lines: EmissionLine[] };
  plan: PlanResponse | null;
  personal: null | { is_sample?: boolean; period: string; all: Summary; verified_only: Summary; unverified_kg: number; lines: EmissionLine[]; top_actions: RankedAction[] };
  organization: null | { name: string; period: { label: string }; summary: Summary; by_scope: Record<string, number>; caveat: string;
    by_facility: { id: string; name: string; city: string; kg: number; low: number; high: number; by_scope: Record<string, number> }[];
    target: { message: string } };
  placeholders: Placeholder[];
  caveats: string[];
}

const th = "py-1.5 pr-3 text-left font-normal text-muted";
const td = "py-1.5 pr-3 tabular-nums";

function H2({ n, children }: { n: number; children: React.ReactNode }) {
  return <h2 className="mt-10 font-serif text-2xl"><span className="text-muted">{n}.</span> {children}</h2>;
}

export default function Report() {
  const { pathname } = useLocation();
  const mode = pathname.startsWith("/org") ? "organization" : "campus";
  const [r, setR] = useState<ReportData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/report").then((x) => (x.ok ? x.json() : Promise.reject(new Error(`HTTP ${x.status}`)))).then(setR)
      .catch((e: Error) => setErr(e.message));
  }, []);
  if (err) return <p className="p-8 text-center text-warn">Could not build the report: {err}</p>;
  if (!r) return <p className="p-8 text-center text-muted">Building the report…</p>;
  const c = mode === "campus" ? r.campus : null;
  const o = mode === "organization" ? r.organization : null;
  const pers = mode === "campus" ? r.personal : null;
  let n = 0;
  const today = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

  return (
    <main className="mx-auto max-w-4xl px-4 pb-24 print:max-w-none print:px-0">
      <div className="no-print mt-6 flex flex-wrap gap-3">
        <button onClick={() => window.print()} className="rounded-full bg-cta px-4 py-2 text-sm text-cta-ink">Print / save as PDF</button>
        <a href="/api/report.csv" className="rounded-full border border-line bg-panel px-4 py-2 text-sm hover:border-accent">Download CSV (every line)</a>
      </div>

      <header className="mt-8 border-b border-line pb-6">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">Carbon Aura report · {today}</p>
        <h1 className="mt-2 font-serif text-4xl">{c ? c.name : o ? o.name : "Report"}</h1>
        {c && <p className="mt-1 text-sm text-muted">{c.year_label}</p>}
        {(c || o) && r.is_sample && <p className="mt-3 rounded border border-warn/60 px-3 py-2 text-sm text-warn">SAMPLE DATA: made-up {c ? "campus and student" : "organisation"} for demonstration. Not real measurements.</p>}
      </header>
      {c && (<>

      <section className="print-avoid-break">
        <H2 n={++n}>Campus baseline</H2>
        <p className="mt-2 text-sm">
          Predicted <strong>{kg(c.summary.total_kg)} CO2e per year</strong> (illustrative range {kg(c.summary.low)} to {kg(c.summary.high)}),
          from {Math.round(c.kwh).toLocaleString("en-IN")} kWh of electricity plus on-site fuel.
          Scope 2 (electricity) {kg(c.by_scope["2"] ?? 0)}; scope 1 (diesel, LPG) {kg(c.by_scope["1"] ?? 0)}.
          Measured inputs make up {pct(c.summary.provenance_share.measured)} of the total; the rest rests on assumed catalog wattages.
        </p>
      </section>

      <section className="print-avoid-break mt-6 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line"><th className={th}>#</th><th className={th}>Room</th><th className={`${th} text-right`}>kWh/yr</th><th className={`${th} text-right`}>CO2e/yr</th><th className={`${th} text-right`}>Range</th></tr></thead>
          <tbody className="divide-y divide-line">
            {c.rooms.map((x, i) => (
              <tr key={x.name}><td className={td}>{i + 1}</td><td className="py-1.5 pr-3">{x.name}</td>
                <td className={`${td} text-right`}>{Math.round(x.kwh).toLocaleString("en-IN")}</td><td className={`${td} text-right`}>{kg(x.kg)}</td>
                <td className={`${td} text-right text-muted`}>{kg(x.low)} to {kg(x.high)}</td></tr>
            ))}
            {c.site_lines.map((l) => (
              <tr key={l.activity_id}><td className={td}></td><td className="py-1.5 pr-3">{l.label} (scope 1)</td><td className={td}></td>
                <td className={`${td} text-right`}>{kg(l.kg)}</td><td className={`${td} text-right text-muted`}>{kg(l.low)} to {kg(l.high)}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-sm text-muted">By load type: {c.summary.by_category.map((x) => `${CATEGORY_LABEL[x.category] ?? x.category} ${pct(x.share)}`).join(" · ")}</p>
      </section>

      {r.plan && <section className="print-avoid-break">
        <H2 n={++n}>Proposed savings ({pct(r.plan.target_pct)} target)</H2>
        <p className="mt-2 text-sm">{r.plan.message} That is {kg(r.plan.achieved_kg)} of {kg(r.plan.baseline_kg)} per year.</p>
        <table className="mt-4 w-full text-sm">
          <thead><tr className="border-b border-line"><th className={th}>Step</th><th className={th}>Action</th><th className={`${th} text-right`}>₹/tonne</th><th className={`${th} text-right`}>Combined</th></tr></thead>
          <tbody className="divide-y divide-line">
            {r.plan.steps.map((s, i) => (
              <tr key={s.action_id}><td className={td}>{i + 1}</td><td className="py-1.5 pr-3">{s.label}</td>
                <td className={`${td} text-right`}>{inr(s.inr_per_tonne)}</td><td className={`${td} text-right`}>{pct(s.combined_pct)}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">Combined = all actions up to that step, recomputed together (never added one by one). Negative ₹/tonne = the action saves money.</p>
      </section>}
      </>)}

      {pers && <section className="print-avoid-break">
        <H2 n={++n}>{pers.is_sample ? "Sample student" : "Your footprint"}, {monthLabel(pers.period)}</H2>
        <p className="mt-2 text-sm">
          {kg(pers.all.total_kg)} CO2e for the month (range {kg(pers.all.low)} to {kg(pers.all.high)});
          {" "}{kg(pers.verified_only.total_kg)} without the unverified metro and waste factors.
          Biggest source: {pers.all.biggest_source ? CATEGORY_LABEL[pers.all.biggest_source.category] : "none"}.
        </p>
        <table className="mt-4 w-full text-sm">
          <thead><tr className="border-b border-line"><th className={th}>Top actions</th><th className={`${th} text-right`}>CO2e/yr</th><th className={`${th} text-right`}>₹/yr</th><th className={th}>Effort</th></tr></thead>
          <tbody className="divide-y divide-line">
            {pers.top_actions.map((a) => (
              <tr key={a.id}><td className="py-1.5 pr-3">{a.label}</td><td className={`${td} text-right`}>{kg(a.co2_saved_kg_year)}</td>
                <td className={`${td} text-right`}>{a.rupees_saved_year === null ? "not estimated" : inr(a.rupees_saved_year)}</td><td className="py-1.5">{a.effort}</td></tr>
            ))}
          </tbody>
        </table>
      </section>}

      {o && <section className="print-avoid-break">
        <H2 n={++n}>Organization: {o.name}, {o.period.label}</H2>
        <p className="mt-2 text-sm">
          {kg(o.summary.total_kg)} CO2e (range {kg(o.summary.low)} to {kg(o.summary.high)}).
          Scope 1 {kg(o.by_scope["1"] ?? 0)} · scope 2 {kg(o.by_scope["2"] ?? 0)} · scope 3 {kg(o.by_scope["3"] ?? 0)}. {o.target.message}
        </p>
        <table className="mt-4 w-full text-sm">
          <thead><tr className="border-b border-line"><th className={th}>Facility</th><th className={`${th} text-right`}>Scope 1</th><th className={`${th} text-right`}>Scope 2</th><th className={`${th} text-right`}>Scope 3</th><th className={`${th} text-right`}>Total</th></tr></thead>
          <tbody className="divide-y divide-line">
            {o.by_facility.map((f) => (
              <tr key={f.id}><td className="py-1.5 pr-3">{f.name}, {f.city}</td>
                {["1", "2", "3"].map((s) => <td key={s} className={`${td} text-right`}>{kg(f.by_scope[s] ?? 0)}</td>)}
                <td className={`${td} text-right`}>{kg(f.kg)}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 rounded border border-line px-3 py-2 text-xs"><strong>Boundary:</strong> {o.caveat}</p>
      </section>}

      <section>
        <H2 n={++n}>Assumptions and caveats</H2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">{r.caveats.map((x) => <li key={x}>{x}</li>)}</ul>
        <h3 className="mt-6 text-sm font-medium">Unverified placeholders used above</h3>
        <table className="mt-2 w-full text-xs">
          <thead><tr className="border-b border-line"><th className={th}>Where</th><th className={th}>Item</th><th className={th}>Value</th></tr></thead>
          <tbody className="divide-y divide-line">
            {r.placeholders.map((p, i) => (
              <tr key={i} className="print-avoid-break"><td className="py-1 pr-3 text-muted">{p.group}</td><td className="py-1 pr-3">{p.name}</td><td className="py-1 tabular-nums">{p.value}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 text-xs text-muted">Every emission factor, with its source link and year, is listed on the methodology page.</p>
      </section>
    </main>
  );
}
