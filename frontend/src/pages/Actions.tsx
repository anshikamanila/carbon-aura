import { useEffect, useState } from "react";
import { api } from "../api";
import type { PersonalInputs, Prices, RankResponse, RankedAction } from "../types";
import { debounced, inr, kg, monthLabel } from "../format";
import { SampleBanner } from "../components/Badges";
import { Card, NumField, PageHeader } from "../components/ui";
import { WhyThis } from "../components/AiBits";

const EFFORT_DOT: Record<string, string> = { Easy: "●○○", Medium: "●●○", Hard: "●●●" };

function Money({ a }: { a: RankedAction }) {
  return a.rupees_saved_year === null
    ? <span className="text-muted" title="We have no sourced price for this (e.g. fares)">₹ not estimated</span>
    : <span>{inr(a.rupees_saved_year)}/yr</span>;
}

function ActionRow({ a, checked, onCheck, inputs, prices }: { a: RankedAction; checked: boolean; onCheck: () => void; inputs: PersonalInputs; prices: Prices }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-4">
      <div className="flex items-start gap-3">
        <input type="checkbox" checked={checked} onChange={onCheck} aria-label={`Combine ${a.label}`}
          className="mt-1 accent-[var(--color-accent)]" />
        <div className="min-w-0 flex-1">
          <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="text-left">
            <p className="text-sm">{a.label}</p>
            <p className="mt-1 text-xs text-muted">
              {kg(a.co2_saved_kg_year)} CO2e/yr · <Money a={a} /> · {a.effort} <span aria-hidden>{EFFORT_DOT[a.effort]}</span>
            </p>
          </button>
          {open && (
            <div className="mt-3 space-y-2 text-xs text-muted">
              <p>{a.description}</p>
              <p className="rounded-md bg-ink p-2 font-mono leading-relaxed break-words">{a.formula}</p>
              <p>
                One-off cost {a.capex_inr ? inr(a.capex_inr) : "none"}
                {a.payback_years !== null && a.capex_inr > 0 && ` · payback ${a.payback_years.toFixed(1)} yr`}
                {a.inr_per_tonne !== null && ` · ${inr(a.inr_per_tonne)} per tonne avoided${a.inr_per_tonne < 0 ? " (saves money)" : ""}`}
              </p>
              {a.assumptions.length > 0 && (
                <ul>{a.assumptions.map((s) => (
                  <li key={s.name}><span className="text-warn">! unverified</span> {s.name}: {s.value} {s.unit} ({s.note})</li>
                ))}</ul>
              )}
              <WhyThis actionId={a.id} inputs={inputs} prices={prices} />
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

export default function Actions() {
  const [baseline, setBaseline] = useState<PersonalInputs | null>(null);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [combine, setCombine] = useState<string[]>([]);
  const [r, setR] = useState<RankResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.sample().then((s) => setBaseline(s.records[s.records.length - 1].inputs)).catch((e: Error) => setErr(e.message));
  }, []);

  useEffect(() => {
    if (!baseline) return;
    return debounced((signal) => api.rank({ inputs: baseline, prices: prices ?? undefined, combine }, signal)
      .then((res) => { setR(res); if (!prices) setPrices(res.prices); setErr(null); })
      .catch((e: Error) => { if (e.name !== "AbortError") setErr(e.message); }));
  }, [baseline, prices, combine]);

  if (err) return <p className="p-8 text-center text-warn">Could not rank actions: {err}</p>;
  if (!r || !baseline || !prices) return <p className="p-8 text-center text-muted">Loading…</p>;
  const top = r.top3.map((id) => r.ranked.find((a) => a.id === id)!);
  const toggle = (id: string) => setCombine((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <>
      <SampleBanner edited={false} />
      <main className="mx-auto max-w-3xl px-4 pb-24">
        <PageHeader kicker="Reduce" title="What would help most">
          Based on {monthLabel(baseline.period)} × 12. Ranked by CO2 saved per year.
        </PageHeader>

        <section className="mt-6 grid gap-3 sm:grid-cols-3">
          {top.map((a, i) => (
            <Card key={a.id}>
              <p className="text-xs text-muted">#{i + 1} · {a.effort}</p>
              <p className="mt-1 font-serif text-lg leading-snug">{a.label}</p>
              <p className="mt-3 font-serif text-2xl">{kg(a.co2_saved_kg_year)}<span className="text-sm text-muted"> CO2e/yr</span></p>
              <p className="mt-1 text-sm"><Money a={a} /></p>
            </Card>
          ))}
        </section>

        <section className="mt-6 grid grid-cols-2 gap-3">
          <NumField label="Electricity price ₹/kWh" step={0.5} value={prices.tariff_inr_per_kwh} flag="placeholder, use your bill"
            onChange={(v) => setPrices({ ...prices, tariff_inr_per_kwh: v })} />
          <NumField label="LPG price ₹/kg" step={1} value={prices.lpg_inr_per_kg} flag="placeholder"
            onChange={(v) => setPrices({ ...prices, lpg_inr_per_kg: v })} />
        </section>

        <section className="mt-10">
          <h2 className="font-serif text-2xl">All actions</h2>
          <p className="mt-1 text-sm text-muted">Tick several to see their combined effect. Tap one for its formula and assumptions.</p>
          {r.combined && (
            <Card className="mt-4">
              <p className="text-sm">Together: <span className="text-accent">{kg(r.combined.co2_saved_kg_year)} CO2e/yr</span>
                {r.combined.rupees_saved_year !== null && <> · {inr(r.combined.rupees_saved_year)}/yr</>}</p>
              <p className="mt-1 text-xs text-muted">
                Adding them one by one would claim {kg(r.combined.naive_sum_kg_year)}. We recompute them together because actions overlap
                (e.g. you can't both share a cab and stop taking it).
              </p>
            </Card>
          )}
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {r.ranked.map((a) => <ActionRow key={a.id} a={a} checked={combine.includes(a.id)} onCheck={() => toggle(a.id)} inputs={baseline} prices={prices} />)}
          </ul>
          <p className="mt-4 text-xs text-muted">
            Saving percentages, prices and one-off costs are placeholders (flagged unverified) until the team sources them.
            ₹ per tonne = (one-off cost ÷ lifetime − ₹ saved per year) ÷ tonnes saved per year, with no discounting.
          </p>
        </section>
      </main>
    </>
  );
}
