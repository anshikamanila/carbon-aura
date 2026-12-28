import { useEffect, useState } from "react";
import type { Factor } from "../types";
import { CATEGORY_LABEL, pct } from "../format";
import { QualityFlag } from "../components/Badges";
import { PageHeader } from "../components/ui";

interface Method {
  factors: (Factor & { valid_for: { from: string; to: string } | null })[];
  input_bands: Record<string, number>; factor_bands: Record<string, number>;
  scopes: Record<string, string>; caveats: string[];
  placeholders: { group: string; name: string; value: string | number; note: string }[];
}

export default function Methodology() {
  const [m, setM] = useState<Method | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/methodology").then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).then(setM)
      .catch((e: Error) => setErr(e.message));
  }, []);
  if (err) return <p className="p-8 text-center text-warn">Could not load the methodology: {err}</p>;
  if (!m) return <p className="p-8 text-center text-muted">Loading…</p>;
  const groups = [...new Set(m.factors.map((f) => f.category))];

  return (
    <main className="mx-auto max-w-5xl px-4 pb-24">
      <PageHeader kicker="Methodology" title="Where every number comes from">
        Generated from the app's factor table ({m.factors.length} factors). Nothing here is typed by hand.
      </PageHeader>

      <section className="mt-8 grid gap-8 md:grid-cols-2">
        <div>
          <h2 className="font-serif text-2xl">How we calculate</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted">{m.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
        <div>
          <h2 className="font-serif text-2xl">Scopes</h2>
          <dl className="mt-3 space-y-2 text-sm">{Object.entries(m.scopes).map(([k, v]) => (
            <div key={k}><dt className="inline font-medium">Scope {k}: </dt><dd className="inline text-muted">{v}</dd></div>))}</dl>
          <h2 className="mt-8 font-serif text-2xl">Illustrative ranges</h2>
          <p className="mt-2 text-sm text-muted">Placeholders, not measurements. Each line uses the larger of the two.</p>
          <table className="mt-3 w-full text-sm">
            <tbody className="divide-y divide-line">
              {Object.entries(m.input_bands).map(([k, v]) => <tr key={k}><td className="py-1 capitalize">Input: {k}</td><td className="py-1 text-right">±{pct(v)}</td></tr>)}
              {Object.entries(m.factor_bands).map(([k, v]) => <tr key={k}><td className="py-1 capitalize">Factor: {k}</td><td className="py-1 text-right">±{pct(v)}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>

      {groups.map((g) => (
        <section key={g} className="mt-12">
          <h2 className="font-serif text-2xl">{CATEGORY_LABEL[g] ?? g}</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="text-xs text-muted"><tr className="border-b border-line">
                <th className="py-2 pr-3 font-normal">Factor</th><th className="py-2 pr-3 font-normal">Value</th><th className="py-2 pr-3 font-normal">Quality</th>
                <th className="py-2 pr-3 font-normal">Scope</th><th className="py-2 pr-3 font-normal">Source (year)</th></tr></thead>
              <tbody className="divide-y divide-line">
                {m.factors.filter((f) => f.category === g).map((f) => (
                  <tr key={f.id} className="align-top">
                    <td className="py-2 pr-3">{f.label}{f.valid_for && <span className="block text-xs text-muted">{f.valid_for.from} to {f.valid_for.to}</span>}</td>
                    <td className="py-2 pr-3 tabular-nums whitespace-nowrap">{f.value} <span className="text-xs text-muted">{f.unit}</span></td>
                    <td className="py-2 pr-3"><span className="capitalize">{f.quality}</span> <QualityFlag q={f.quality} /></td>
                    <td className="py-2 pr-3">{f.scope}</td>
                    <td className="py-2 pr-3 text-xs">
                      {f.source_url ? <a href={f.source_url} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">{f.source_name}</a> : f.source_name}
                      {" "}({f.source_year})
                      <span className="mt-1 block text-muted">{f.notes}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <section className="mt-12">
        <h2 className="font-serif text-2xl">Unverified placeholders</h2>
        <p className="mt-1 text-sm text-muted">Numbers the team has not sourced yet. They are flagged wherever they appear.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-xs">
            <tbody className="divide-y divide-line">
              {m.placeholders.map((p, i) => <tr key={i}><td className="py-1.5 pr-3 text-muted">{p.group}</td><td className="py-1.5 pr-3">{p.name}</td><td className="py-1.5 pr-3 tabular-nums">{p.value}</td><td className="py-1.5 text-muted">{p.note}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
