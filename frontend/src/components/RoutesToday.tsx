import { useState } from "react";
import { Link } from "react-router-dom";
import { me } from "../api";
import { kg } from "../format";
import type { Journey, Leg } from "../types";
import { Icon } from "./Icon";
import { isoDay } from "./kit";

// Typical vehicle class per mode for one-tap corrections (all sourced factors); exact classes are set in Inputs → Travel.
export const MODE_DEFAULT: Record<string, { label: string; factor_id: string | null }> = {
  walk: { label: "Walk", factor_id: null },
  cycle: { label: "Cycle", factor_id: null },
  bus: { label: "Bus", factor_id: "bus_intracity" },
  metro: { label: "Metro", factor_id: "metro_india" },
  auto: { label: "Auto", factor_id: "auto_cng" },
  two_wheeler: { label: "Two-wheeler", factor_id: "twowheeler_motorcycle_lt125" },
  cab: { label: "Cab", factor_id: "car_petrol_hatchback_lt1400" },
  car: { label: "Car", factor_id: "car_petrol_hatchback_lt1400" },
};

const STATUS_TEXT: Record<string, { t: string; c: string }> = {
  expected: { t: "Expected", c: "bg-panel-2 text-muted" },
  confirmed: { t: "Confirmed", c: "bg-accent-soft text-accent" },
  corrected: { t: "Corrected", c: "bg-accent-soft text-accent" },
  not_taken: { t: "Not taken", c: "bg-panel-2 text-muted" },
  exception: { t: "Holiday / no class", c: "bg-panel-2 text-muted" },
};

export function legsText(legs: Leg[]): string {
  return legs.map((l) => `${MODE_DEFAULT[l.mode]?.label ?? l.mode} ${l.km} km`).join(" + ");
}

export function RoutesToday({ day, journeys, onChange }: { day: string; journeys: Journey[]; onChange: () => void }) {
  const [fixing, setFixing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const past = day <= isoDay(new Date());

  const log = (j: Journey, status: string, legs?: Leg[]) => {
    setErr(null);
    me.logJourney({ day, route_id: j.route_id, status, legs }).then(() => { setFixing(null); onChange(); }).catch((e: Error) => setErr(e.message));
  };

  if (!journeys.length) return (
    <p className="text-sm text-muted">No common routes on this day. <Link to="/inputs/travel" className="text-accent underline">Set up your routes</Link> and journeys appear here to confirm.</p>
  );
  return (
    <div>
      <ul className="divide-y divide-line">
        {journeys.map((j) => {
          const out = j.legs.filter((l) => l.direction === "outbound").map((l) => l.leg);
          const km = out.reduce((a, l) => a + l.km, 0);
          const st = STATUS_TEXT[j.status];
          return (
            <li key={j.route_id} className="py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{j.name}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] ${st.c}`}>{st.t}</span>
                <span className="ml-auto tabular-nums text-sm">{j.status === "not_taken" || j.status === "exception" ? "0 kg" : kg(j.kg)}</span>
              </div>
              {out.length > 0 && <p className="mt-0.5 text-xs text-muted">{legsText(out)} · there and back</p>}
              {j.status === "not_taken" && <p className="mt-0.5 text-xs text-muted">Marked not taken by you; the avoided amount is not counted as a verified saving.</p>}
              {j.status !== "exception" && (
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  {j.status !== "confirmed" && past && <button onClick={() => log(j, "confirmed")} className="inline-flex items-center gap-1 rounded-full bg-cta px-3 py-1 text-cta-ink"><Icon name="check" size={13} /> Confirm</button>}
                  <button onClick={() => setFixing(fixing === j.route_id ? null : j.route_id)} disabled={!past} className="rounded-full border border-line px-3 py-1 hover:border-accent disabled:opacity-40">Went differently</button>
                  {j.status !== "not_taken" && <button onClick={() => log(j, "not_taken")} className="rounded-full border border-line px-3 py-1 hover:border-accent">Didn't go</button>}
                  {j.status !== "expected" && <button onClick={() => log(j, "expected")} className="rounded-full px-3 py-1 text-muted underline-offset-4 hover:underline">Undo</button>}
                </div>
              )}
              {fixing === j.route_id && (
                <div className="rise mt-3 rounded-2xl bg-panel-2 p-3">
                  <p className="text-xs text-muted">How did you actually go? Same distance ({km} km each way), one tap:</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(MODE_DEFAULT).map(([mode, v]) => (
                      <button key={mode} onClick={() => log(j, "corrected", [{ mode, factor_id: v.factor_id, km, occupancy: 1 }])}
                        className="rounded-full border border-line bg-panel px-3 py-1 text-xs hover:border-accent">{v.label}</button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {err && <p role="alert" className="mt-2 text-sm text-warn">{err}</p>}
    </div>
  );
}
