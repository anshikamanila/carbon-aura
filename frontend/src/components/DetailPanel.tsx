import { useEffect } from "react";
import type { EmissionLine, Summary } from "../types";
import { CATEGORY_LABEL, SCOPE_TEXT, kg, pct } from "../format";
import { ProvenanceBadge, QualityFlag } from "./Badges";

export type Detail =
  | { kind: "line"; line: EmissionLine }
  | { kind: "total"; summary: Summary; lines: EmissionLine[]; includeUnverified: boolean }
  | { kind: "category"; category: string; lines: EmissionLine[] }
  | { kind: "lines"; title: string; period: string; lines: EmissionLine[] };

function LinesDetail({ period, lines }: { period: string; lines: EmissionLine[] }) {
  const total = lines.reduce((s, l) => s + l.kg, 0);
  return (
    <>
      <p className="font-serif text-3xl">{kg(total)} <span className="text-base text-muted">CO2e · {period}</span></p>
      <ul className="mt-4 space-y-4">
        {lines.map((l) => (
          <li key={l.activity_id} className="text-sm">
            <div className="flex justify-between gap-3"><span>{l.label}</span><span className="tabular-nums">{kg(l.kg)}</span></div>
            <div className="mt-1 flex flex-wrap gap-2"><ProvenanceBadge p={l.provenance} /><QualityFlag q={l.factor.quality} /></div>
            <p className="mt-1.5 rounded-md bg-ink p-2 font-mono text-xs leading-relaxed text-muted break-words">{l.formula}</p>
            <p className="mt-1 text-xs text-muted">Factor: {l.factor.label}, {l.factor.value} {l.factor.unit} ·{" "}
              {l.factor.source_url ? <a className="text-accent underline" href={l.factor.source_url} target="_blank" rel="noreferrer">{l.factor.source_name}</a> : l.factor.source_name}
              {l.factor.period_note ? ` · ${l.factor.period_note}` : ""}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

function LineDetail({ line }: { line: EmissionLine }) {
  const f = line.factor;
  return (
    <>
      <p className="font-serif text-3xl">{kg(line.kg)} <span className="text-base text-muted">CO2e / month</span></p>
      <p className="mt-1 text-sm text-muted">
        Illustrative range {kg(line.low)} to {kg(line.high)} (±{pct(line.band)})
      </p>
      <div className="mt-3 flex flex-wrap gap-2"><ProvenanceBadge p={line.provenance} /><QualityFlag q={f.quality} /></div>

      <h3 className="mt-6 text-xs uppercase tracking-wider text-muted">Formula</h3>
      <p className="mt-1 rounded-md bg-ink p-3 font-mono text-sm leading-relaxed break-words">{line.formula}</p>

      <h3 className="mt-6 text-xs uppercase tracking-wider text-muted">Emission factor</h3>
      <dl className="mt-2 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted">Factor</dt><dd>{f.label}</dd>
        <dt className="text-muted">Value</dt><dd>{f.value} {f.unit}</dd>
        <dt className="text-muted">Quality</dt><dd className="capitalize">{f.quality}</dd>
        {f.period_note && (<><dt className="text-muted">Year used</dt><dd>{f.period_note}</dd></>)}
        <dt className="text-muted">Source</dt>
        <dd>
          {f.source_url ? (
            <a className="text-accent underline underline-offset-2" href={f.source_url} target="_blank" rel="noreferrer">{f.source_name}</a>
          ) : f.source_name}
        </dd>
        <dt className="text-muted">Source year</dt><dd>{f.source_year}</dd>
        <dt className="text-muted">Scope</dt><dd>{SCOPE_TEXT[line.scope]}</dd>
      </dl>
      {f.notes && <p className="mt-4 text-sm leading-relaxed text-muted">{f.notes}</p>}
      <p className="mt-4 text-xs leading-relaxed text-muted">
        Range rule: we use the larger of the input band (measured 5%, entered 10%, assumed 30%) and the
        factor band (official 5%, derived 15%, unverified 40%). These bands are illustrative placeholders, not measurements.
      </p>
    </>
  );
}

function TotalDetail({ summary, lines, includeUnverified }: { summary: Summary; lines: EmissionLine[]; includeUnverified: boolean }) {
  const used = lines.filter((l) => summary.line_ids.includes(l.activity_id));
  return (
    <>
      <p className="font-serif text-3xl">{kg(summary.total_kg)} <span className="text-base text-muted">CO2e / month</span></p>
      <p className="mt-1 text-sm text-muted">Illustrative range {kg(summary.low)} to {kg(summary.high)}</p>
      <h3 className="mt-6 text-xs uppercase tracking-wider text-muted">How the total is built</h3>
      <p className="mt-1 rounded-md bg-ink p-3 font-mono text-sm leading-relaxed break-words">
        {used.map((l) => kg(l.kg)).join(" + ")} = {kg(summary.total_kg)}
      </p>
      <p className="mt-4 text-sm leading-relaxed text-muted">
        {includeUnverified
          ? "Includes items whose emission factor is unverified (flagged)."
          : "Unverified items are left out of this total."}{" "}
        The range combines each line's ± amount as a root-sum-of-squares, which assumes the lines' errors are
        independent of each other. The bands are illustrative.
      </p>
    </>
  );
}

function CategoryDetail({ category, lines }: { category: string; lines: EmissionLine[] }) {
  const items = lines.filter((l) => l.category === category);
  const total = items.reduce((s, l) => s + l.kg, 0);
  return (
    <>
      <p className="font-serif text-3xl">{kg(total)} <span className="text-base text-muted">CO2e / month</span></p>
      <ul className="mt-4 space-y-3">
        {items.map((l) => (
          <li key={l.activity_id} className="text-sm">
            <div className="flex justify-between gap-3"><span>{l.label}</span><span>{kg(l.kg)}</span></div>
            <p className="mt-1 font-mono text-xs text-muted break-words">{l.formula}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

export function DetailPanel({ detail, onClose }: { detail: Detail | null; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!detail) return null;

  const title =
    detail.kind === "line" ? detail.line.label
      : detail.kind === "total" ? "Total this month"
        : detail.kind === "lines" ? detail.title
          : CATEGORY_LABEL[detail.category] ?? detail.category;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <button aria-label="Close" className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={onClose} />
      <div className="rise relative max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-line bg-panel p-6 shadow-[var(--shadow-lift)] sm:rounded-3xl">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="font-serif text-xl">{title}</h2>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-muted hover:text-text" aria-label="Close panel">✕</button>
        </div>
        {detail.kind === "line" && <LineDetail line={detail.line} />}
        {detail.kind === "total" && <TotalDetail {...detail} />}
        {detail.kind === "category" && <CategoryDetail {...detail} />}
        {detail.kind === "lines" && <LinesDetail {...detail} />}
      </div>
    </div>
  );
}
