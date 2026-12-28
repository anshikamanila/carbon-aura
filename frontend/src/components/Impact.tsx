import { useEffect, useState } from "react";
import { kg, monthLabel, pct } from "../format";
import { CountUp, Kicker } from "./kit";

interface Impact { has_data: boolean; is_sample: boolean; targets_completed: number; measured_months: number; months: number; note?: string;
  first_period?: string; last_period?: string; months_compared?: number; kwh_first?: number; kwh_last?: number; kwh_change_pct?: number;
  electricity_kg_first?: number; electricity_kg_last?: number; footprint_kg_first?: number; footprint_kg_last?: number; footprint_change_pct?: number }

const span = (s?: string) => (s ? s.split(" to ").map(monthLabel).join(" – ") : "");

/** What the user's own measured bills show changed, never an estimate dressed up as a saving. */
export function ImpactCard() {
  const [d, setD] = useState<Impact | null>(null);
  useEffect(() => { fetch("/api/me/impact").then((r) => (r.ok ? r.json() : null)).then(setD).catch(() => undefined); }, []);
  if (!d) return null;
  if (!d.has_data) return (
    <section className="surface mt-6 rounded-[28px] p-5 text-sm text-muted sm:p-6"><Kicker>Observed change</Kicker>
      <p className="mt-2">{d.note} You have {d.measured_months} so far.</p></section>
  );
  const down = (d.kwh_change_pct ?? 0) <= 0;
  return (
    <section className="hero grain relative mt-6 overflow-hidden rounded-[28px] p-6 sm:p-7" aria-label="Observed change from your bills">
      <div className="relative grid gap-6 sm:grid-cols-3">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-[#d4b67a]">Observed on your bills</p>
          <p className="mt-2 font-serif text-5xl text-[#f6f0e1]"><CountUp value={Math.abs((d.kwh_change_pct ?? 0) * 100)} format={(x) => `${down ? "−" : "+"}${x.toFixed(0)}%`} /></p>
          <p className="text-sm text-[#c5d2c3]">electricity: {Math.round(d.kwh_first ?? 0)} → {Math.round(d.kwh_last ?? 0)} kWh a month</p>
        </div>
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-[#d4b67a]">Whole footprint</p>
          <p className="mt-2 font-serif text-5xl text-[#f6f0e1]">{(d.footprint_change_pct ?? 0) <= 0 ? "−" : "+"}{pct(Math.abs(d.footprint_change_pct ?? 0))}</p>
          <p className="text-sm text-[#c5d2c3]">{kg(d.footprint_kg_first ?? 0)} → {kg(d.footprint_kg_last ?? 0)} a month</p>
        </div>
        <div className="rounded-2xl bg-black/15 p-4 text-[12.5px] leading-relaxed text-[#e9e3d2] ring-1 ring-white/10">
          Average of {span(d.first_period)} vs {span(d.last_period)} ({d.months_compared} months each), {d.measured_months} measured bills, {d.targets_completed} daily targets completed.
          <span className="mt-1.5 block text-[11px] text-[#a9bba9]">{d.note}{d.is_sample ? " SAMPLE data." : ""}</span>
        </div>
      </div>
    </section>
  );
}
