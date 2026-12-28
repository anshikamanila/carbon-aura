import { lazy, Suspense, useEffect, useState } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import { api, hub, type Coach, type TodaySwap } from "../../api";
import { Icon } from "../../components/Icon";
import { Leaves } from "../../components/Leaves";
import { MODE_DEFAULT } from "../../components/RoutesToday";
import { Kicker, PageTitle, Sparkline, isoDay } from "../../components/kit";
import { kg, monthLabel, pct } from "../../format";
import type { RankResponse } from "../../types";
import { Months } from "./Simulate";

const Trips = lazy(() => import("../Trips"));
const TABS = [
  { id: "today", label: "Today" },
  { id: "months", label: "Over the months" },
  { id: "actions", label: "Best actions" },
  { id: "trip", label: "Compare a trip" },
];
const CAT: Record<string, "travel" | "electricity" | "cooking_gas" | "waste"> = {
  cab_to_metro: "travel", cab_to_bus: "travel", share_cabs: "travel", bike_to_bus: "travel", cycle_short_trips: "travel",
  ac_24: "electricity", led_lights: "electricity", standby_off: "electricity", pressure_cooker: "cooking_gas", compost: "waste", segregate_recycle: "waste",
};

/** "Make it today's target": one tap from a what-if to the daily checklist (same points rules as everything else). */
export function TargetButton({ k, label, category, estKg }: { k: string; label: string; category: string; estKg: number }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  if (state === "done") return <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-3 py-1 text-xs font-medium text-accent"><Icon name="check" size={13} /> Today's target</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button disabled={state === "busy"} onClick={() => { setState("busy"); hub.addTarget({ day: isoDay(new Date()), key: k, label, category, est_kg: estKg }).then(() => setState("done")).catch((e: Error) => setState(e.message)); }}
        className="inline-flex items-center gap-1 rounded-full bg-cta px-3 py-1 text-xs font-medium text-cta-ink transition hover:brightness-110 disabled:opacity-50">
        <Icon name="target" size={13} /> Make it today's target</button>
      {state !== "idle" && state !== "busy" && <span className="text-xs text-warn">{state}</span>}
    </span>
  );
}

function CoachCard() {
  const [c, setC] = useState<Coach | null>(null);
  const [thinking, setThinking] = useState(false);
  useEffect(() => {
    // Engine numbers first (instant), then the AI's wording if it is switched on.
    hub.coach(false).then((x) => {
      setC(x);
      if (x.ai_available) { setThinking(true); hub.coach(true).then(setC).catch(() => undefined).finally(() => setThinking(false)); }
    }).catch(() => undefined);
  }, []);
  if (!c) return <div className="h-48 animate-pulse rounded-[28px] bg-panel-2" />;
  if (!c.has_data) return null;
  return (
    <section className="hero grain relative overflow-hidden rounded-[28px] p-6 sm:p-7" aria-labelledby="coach-title">
      <Leaves count={6} />
      <div className="relative grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <p className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.22em] text-[#d4b67a]"><Icon name="sparkle" size={14} /> Your coach{c.source !== "template" ? " · AI" : ""}</p>
          <h2 id="coach-title" className={`mt-2 font-serif text-[26px] leading-snug text-[#f6f0e1] transition-opacity duration-500 ${thinking ? "opacity-60" : ""}`}>{c.text}</h2>
          {thinking && <p className="mt-2 flex items-center gap-2 text-xs text-[#e6cf9c]" role="status"><span className="h-1.5 w-1.5 animate-ping rounded-full bg-[#e6cf9c]" /> Your coach is writing a personal note…</p>}
          <p className="mt-3 text-xs text-[#a9bba9]">{c.note}</p>
        </div>
        <div className="rounded-2xl bg-black/15 p-4 ring-1 ring-white/10">
          <p className="text-[11px] uppercase tracking-[0.18em] text-[#a9bba9]">Next month, projected</p>
          <p className="mt-1 font-serif text-4xl text-[#f6f0e1]">{kg(c.projection_kg)}</p>
          <p className="text-xs text-[#a9bba9]">range {kg(c.range_kg[0])} – {kg(c.range_kg[1])} · {c.trend_pct <= 0 ? "↓" : "↑"} {pct(Math.abs(c.trend_pct))} over {c.months.length} months</p>
          <div className="mt-2 text-[#9fd0ae]"><Sparkline values={c.months.map((m) => m.kg)} label="Monthly footprint" w={220} h={40} /></div>
          <p className="mt-1 text-[11px] text-[#a9bba9]">{monthLabel(c.months[0].period)} – {monthLabel(c.months[c.months.length - 1].period)}</p>
        </div>
      </div>
      <ul className="relative mt-5 grid gap-2 sm:grid-cols-3">
        {c.top_actions.map((a, i) => (
          <li key={a.id} className="rounded-2xl bg-white/[0.07] p-3 ring-1 ring-white/10">
            <p className="text-[11px] text-[#d4b67a]">#{i + 1} would help most</p>
            <p className="mt-0.5 text-sm text-[#f3eee0]">{a.label}</p>
            <p className="text-xs text-[#a9bba9]">{kg(a.kg_year)} a year · about {kg(a.kg_day)} a day · {a.effort}</p>
            <div className="mt-2"><TargetButton k={`action:${a.id}`} label={a.label} category={CAT[a.id] ?? "electricity"} estKg={a.kg_day} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Today() {
  const [d, setD] = useState<{ journeys: TodaySwap[]; note: string } | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  useEffect(() => { hub.today().then(setD).catch(() => setD({ journeys: [], note: "" })); }, []);
  if (!d) return <div className="h-40 animate-pulse rounded-3xl bg-panel-2" />;
  if (!d.journeys.length) return (
    <div className="surface rounded-3xl p-6 text-sm text-muted">No common routes scheduled today. <Link to="/inputs/travel" className="text-accent underline">Set up your routes</Link> to see "what if I took the bus today?".</div>
  );
  return (
    <div className="space-y-4">
      {d.journeys.map((j) => {
        const sel = j.options.find((o) => o.mode === (pick[j.route_id] ?? j.options.find((x) => x.mode === "bus")?.mode)) ?? j.options[0];
        const max = Math.max(j.kg, ...j.options.map((o) => o.kg)) || 1;
        const lab = MODE_DEFAULT[sel.mode]?.label ?? sel.mode;
        return (
          <article key={j.route_id} className="surface rounded-[28px] p-5 sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div><Kicker>What if, today</Kicker><h3 className="mt-1 font-serif text-2xl">{j.name}</h3>
                <p className="text-sm text-muted">{j.km} km each way · usually by {j.current_mode.replace("_", "-")} · {kg(j.kg)} today</p></div>
            </div>
            <div className="no-scrollbar -mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="Instead, go by">
              {j.options.map((o) => (
                <button key={o.mode} role="radio" aria-checked={o.mode === sel.mode} onClick={() => setPick({ ...pick, [j.route_id]: o.mode })}
                  className={`shrink-0 rounded-2xl px-3.5 py-2 text-left text-sm transition ${o.mode === sel.mode ? "bg-cta text-cta-ink shadow-[var(--shadow-soft)]" : "bg-panel-2 text-text hover:bg-accent-soft"}`}>
                  <span className="block font-medium">{MODE_DEFAULT[o.mode]?.label ?? o.mode}</span>
                  <span className="block text-xs opacity-80">{kg(o.kg)}</span>
                </button>
              ))}
            </div>
            <div className="mt-5 space-y-2" aria-hidden>
              {[{ l: "As planned", v: j.kg, c: "var(--series-base)" }, { l: `By ${lab.toLowerCase()}`, v: sel.kg, c: "var(--series-prop)" }].map((b) => (
                <div key={b.l} className="flex items-center gap-3 text-xs"><span className="w-24 shrink-0 text-muted">{b.l}</span>
                  <span className="h-3 rounded-full transition-all duration-700" style={{ width: `${Math.max(2, (b.v / max) * 100)}%`, background: b.c }} />
                  <span className="tabular-nums">{kg(b.v)}</span></div>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <p className="text-sm">{sel.saved_kg > 0 ? <>Saves <strong>{kg(sel.saved_kg)}</strong> today (estimate)</> : sel.saved_kg < 0 ? <>Adds {kg(-sel.saved_kg)} today</> : "Same as planned"}</p>
              {sel.saved_kg > 0 && <TargetButton k={`today:${j.route_id}:${sel.mode}`} label={`Go by ${lab.toLowerCase()} on ${j.name} today`} category="travel" estKg={sel.saved_kg} />}
            </div>
          </article>
        );
      })}
      <p className="text-xs text-muted">{d.note}</p>
    </div>
  );
}

function Actions() {
  const [r, setR] = useState<RankResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.sample().then((s) => { if (!s.records.length) throw new Error("Add a month of inputs first."); return api.rank({ inputs: s.records[s.records.length - 1].inputs, combine: [] }); })
      .then(setR).catch((e: Error) => setErr(e.message));
  }, []);
  if (err) return <p className="text-sm text-muted">{err}</p>;
  if (!r) return <div className="h-40 animate-pulse rounded-3xl bg-panel-2" />;
  const max = Math.max(...r.ranked.map((a) => a.co2_saved_kg_year), 1);
  return (
    <div className="surface rounded-[28px] p-5 sm:p-6">
      <p className="text-sm text-muted">Ranked by the engine on your latest month × 12. Turn any of them into today's target.</p>
      <ul className="mt-4 space-y-3">
        {r.ranked.map((a) => (
          <li key={a.id} className="rounded-2xl bg-panel-2/50 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium">{a.label}</span><span className="tabular-nums text-sm">{kg(a.co2_saved_kg_year)} / yr</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-panel"><div className="h-full rounded-full bg-accent transition-all duration-700" style={{ width: `${(a.co2_saved_kg_year / max) * 100}%` }} /></div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>{a.effort} · {a.rupees_saved_year === null ? "₹ not estimated" : `₹${Math.round(a.rupees_saved_year).toLocaleString("en-IN")} / yr (placeholder prices)`}</span>
              <TargetButton k={`action:${a.id}`} label={a.label} category={CAT[a.id] ?? "electricity"} estKg={a.co2_saved_kg_year / 365} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function WhatIf() {
  const { tab = "today" } = useParams();
  const cur = TABS.find((t) => t.id === tab)?.id ?? "today";
  return (
    <main className="px-4 pb-24 sm:px-8">
      <PageTitle kicker="Personal" title="What if…?">Try a change, see what it saves, and make it today's target in one tap.</PageTitle>
      <div className="mt-6"><CoachCard /></div>
      <nav aria-label="What-if" className="no-scrollbar -mx-4 mt-8 flex gap-1 overflow-x-auto px-4">
        {TABS.map((t) => (
          <NavLink key={t.id} to={`/simulate/${t.id}`} className={() => `shrink-0 rounded-full px-4 py-2 text-sm transition ${cur === t.id ? "bg-cta text-cta-ink shadow-[var(--shadow-soft)]" : "bg-panel text-muted ring-1 ring-line hover:text-text"}`}>{t.label}</NavLink>
        ))}
      </nav>
      <div className="mt-5">
        {cur === "today" && <Today />}
        {cur === "months" && <Months />}
        {cur === "actions" && <Actions />}
        {cur === "trip" && <div className="-mx-4 sm:-mx-8"><Suspense fallback={<p className="p-6 text-muted">Loading…</p>}><Trips /></Suspense></div>}
      </div>
      <p className="mt-8 text-xs text-muted"><Link to="/insights" className="text-accent underline">History & insights</Link> shows how past months went.</p>
    </main>
  );
}
