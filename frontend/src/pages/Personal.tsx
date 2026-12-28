import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { Factor, Footprint, PersonalInputs, SampleProfile } from "../types";
import { CATEGORY_LABEL, kg, monthLabel, pct } from "../format";
import { ProvenanceBadge, QualityFlag, SampleBanner } from "../components/Badges";
import { DetailPanel, type Detail } from "../components/DetailPanel";
import { ShareBar } from "../components/ShareBar";
import { BreakdownChart } from "../components/BreakdownChart";
import { InputsEditor } from "../components/InputsEditor";

export default function Personal() {
  const [sample, setSample] = useState<SampleProfile | null>(null);
  const [factors, setFactors] = useState<Factor[]>([]);
  const [period, setPeriod] = useState<string>("");
  const [edits, setEdits] = useState<Record<string, PersonalInputs>>({});
  const [fp, setFp] = useState<Footprint | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [includeUnverified, setIncludeUnverified] = useState(true);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const save = () => {
    const inp = edits[period];
    if (!inp) return;
    api.saveMonth(inp)
      .then(() => api.sample())
      .then((s) => {
        setSample(s);
        setEdits(({ [period]: _, ...rest }) => rest);
        setSaveMsg(`Saved ${monthLabel(period)}.`);
      })
      .catch((e: Error) => setSaveMsg(`Could not save: ${e.message}`));
  };

  useEffect(() => {
    Promise.all([api.sample(), api.factors()])
      .then(([s, f]) => {
        setSample(s);
        setFactors(f.factors);
        setPeriod(s.records[s.records.length - 1]?.period ?? "");
      })
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  const inputs = useMemo(
    () => edits[period] ?? sample?.records.find((r) => r.period === period)?.inputs ?? null,
    [edits, period, sample],
  );

  // Recalculate on the server (the engine is the single source of truth), debounced while typing.
  useEffect(() => {
    if (!inputs) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setBusy(true);
      api.calculate(inputs, ctrl.signal)
        .then((r) => { setFp(r); setCalcError(null); })
        .catch((e: Error) => { if (e.name !== "AbortError") setCalcError(e.message); })
        .finally(() => setBusy(false));
    }, 250);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [inputs]);

  const close = useCallback(() => setDetail(null), []);
  useEffect(() => setSaveMsg(null), [period]);

  if (loadError) return <Centered>Could not load data: {loadError}. Is the backend running?</Centered>;
  if (!sample || !inputs) return <Centered>Loading…</Centered>;

  const view = fp ? (includeUnverified ? fp.all : fp.verified_only) : null;
  const shown = fp ? fp.lines.filter((l) => view!.line_ids.includes(l.activity_id)) : [];
  const edited = period in edits;

  return (
    <>
      <SampleBanner edited={edited} />
      <main className="mx-auto max-w-3xl px-4 pb-24">
        <header className="pt-8">
          <p className="text-xs uppercase tracking-[0.2em] text-muted">Personal footprint</p>
          <h1 className="mt-2 font-serif text-3xl sm:text-4xl">{sample.profile.name}</h1>
        </header>

        <nav aria-label="Month" className="no-scrollbar mt-6 -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {sample.records.map((r) => (
            <button key={r.period} onClick={() => setPeriod(r.period)} aria-pressed={r.period === period}
              ref={(el) => { if (el && r.period === period) el.scrollIntoView({ block: "nearest", inline: "nearest" }); }}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-sm ${r.period === period ? "border-accent text-accent" : "border-line text-muted hover:text-text"}`}>
              {monthLabel(r.period)}{r.period in edits ? " •" : ""}
            </button>
          ))}
        </nav>

        {calcError && <p role="alert" className="mt-6 rounded-md border border-warn/50 p-3 text-sm text-warn">Could not calculate: {calcError}</p>}

        {view && fp && (
          <div className={busy ? "opacity-70 transition-opacity" : "transition-opacity"}>
            {/* Measured vs estimated: kept visible at the top of the dashboard. */}
            <section aria-label="How much is measured" className="sticky top-0 z-10 -mx-4 mt-6 border-b border-line bg-ink/95 px-4 py-3 backdrop-blur">
              <p className="mb-2 text-xs text-muted">How solid are these numbers? Share of this month's CO2e by input type</p>
              <ShareBar share={view.provenance_share} />
            </section>

            <section className="mt-8 grid gap-4 sm:grid-cols-[1.4fr_1fr]">
              <button onClick={() => setDetail({ kind: "total", summary: view, lines: fp.lines, includeUnverified })}
                className="rounded-2xl border border-line bg-panel p-6 text-left hover:border-accent/60">
                <p className="text-xs uppercase tracking-wider text-muted">{monthLabel(period)} total</p>
                <p className="mt-2 font-serif text-5xl">{kg(view.total_kg)}</p>
                <p className="mt-1 text-sm text-muted">CO2e · illustrative range {kg(view.low)} to {kg(view.high)}</p>
                {includeUnverified && fp.unverified_kg > 0 && (
                  <p className="mt-3 text-xs text-warn">Includes {kg(fp.unverified_kg)} from unverified factors</p>
                )}
              </button>
              {view.biggest_source && (
                <button onClick={() => setDetail({ kind: "category", category: view.biggest_source!.category, lines: shown })}
                  className="rounded-2xl border border-line bg-panel p-6 text-left hover:border-accent/60">
                  <p className="text-xs uppercase tracking-wider text-muted">Biggest source</p>
                  <p className="mt-2 font-serif text-3xl">{CATEGORY_LABEL[view.biggest_source.category]}</p>
                  <p className="mt-1 text-sm text-muted">{kg(view.biggest_source.kg)} · {pct(view.biggest_source.share)} of the total</p>
                </button>
              )}
            </section>

            <section className="mt-6 flex items-center justify-between gap-4 rounded-xl border border-line px-4 py-3">
              <div>
                <p className="text-sm">Include unverified items</p>
                <p className="text-xs text-muted">The metro and waste factors are not from official Indian sources yet.</p>
              </div>
              <button role="switch" aria-checked={includeUnverified} onClick={() => setIncludeUnverified((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${includeUnverified ? "bg-accent" : "bg-line"}`}>
                <span className={`absolute top-0.5 h-5 w-5 rounded-full transition-all ${includeUnverified ? "left-[22px] bg-ink" : "left-0.5 bg-muted"}`} />
                <span className="sr-only">Include unverified items</span>
              </button>
            </section>

            <section className="mt-10">
              <h2 className="font-serif text-2xl">Where it comes from</h2>
              <p className="mt-1 text-sm text-muted">Hatched = unverified factor. Tap a bar to see its formulas.</p>
              <div className="mt-4">
                <BreakdownChart lines={fp.lines} includeUnverified={includeUnverified}
                  onSelect={(c) => setDetail({ kind: "category", category: c, lines: shown })} />
              </div>
            </section>

            <section className="mt-10">
              <h2 className="font-serif text-2xl">Every line</h2>
              <p className="mt-1 text-sm text-muted">Tap any number for its formula, factor and source.</p>
              <ul className="mt-4 divide-y divide-line border-y border-line">
                {fp.lines.map((l) => {
                  const excluded = !view.line_ids.includes(l.activity_id);
                  return (
                    <li key={l.activity_id} className={`flex items-center justify-between gap-3 py-3 ${excluded ? "opacity-40" : ""}`}>
                      <div className="min-w-0">
                        <p className="truncate text-sm">{l.label}</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <ProvenanceBadge p={l.provenance} />
                          <QualityFlag q={l.factor.quality} />
                          {excluded && <span className="text-[11px] text-muted">left out of total</span>}
                        </div>
                      </div>
                      <button onClick={() => setDetail({ kind: "line", line: l })}
                        className="shrink-0 rounded-md px-2 py-1 text-right tabular-nums underline decoration-line underline-offset-4 hover:decoration-accent">
                        <span className="block text-base">{kg(l.kg)}</span>
                        <span className="block text-[11px] text-muted">±{pct(l.band)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}

        <section className="mt-12">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-serif text-2xl">Inputs for {monthLabel(period)}</h2>
            <button onClick={() => setEditorOpen((v) => !v)} aria-expanded={editorOpen}
              className="rounded-md border border-line px-3 py-1.5 text-sm hover:border-accent">
              {editorOpen ? "Hide" : "Edit"}
            </button>
          </div>
          {edited && (
            <p className="mt-2 text-xs text-muted">
              You changed this month.{" "}
              <button className="text-accent underline" onClick={save}>Save to history</button>{" · "}
              <button className="underline hover:text-text" onClick={() => setEdits(({ [period]: _, ...rest }) => rest)}>Undo changes</button>
            </p>
          )}
          {saveMsg && !edited && <p className="mt-2 text-xs text-muted" role="status">{saveMsg}</p>}
          {editorOpen && (
            <div className="mt-6">
              <InputsEditor inputs={inputs} factors={factors} onChange={(next) => setEdits((e) => ({ ...e, [period]: next }))} />
            </div>
          )}
        </section>
      </main>
      <DetailPanel detail={detail} onClose={close} />
    </>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="grid min-h-screen place-items-center px-4 text-center text-muted">{children}</main>;
}
