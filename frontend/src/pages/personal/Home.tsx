import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, daily, me, type CheckDay } from "../../api";
import { BillAlerts, CheckInChips, GoalStrip, NoRoutine } from "../../components/CheckIns";
import { useAuth } from "../../auth";
import { DailyTargets } from "../../components/DailyTargets";
import { ImportReview } from "../../components/ImportReview";
import { GardenArt } from "../../components/GardenArt";
import { Icon } from "../../components/Icon";
import { Leaves } from "../../components/Leaves";
import { RoutesToday } from "../../components/RoutesToday";
import { DetailPanel, type Detail } from "../../components/DetailPanel";
import { CountUp, Kicker, Segmented, Sparkline, StatusPill, addDays, btnGhost, btnPrimary, dayLabel, isoDay } from "../../components/kit";
import { kg, pct } from "../../format";
import type { CategoryResult, Dashboard, Factor, Targets, View } from "../../types";

const CAT_META: Record<string, { icon: string; blurb: string }> = {
  travel: { icon: "route", blurb: "Your routes and trips" },
  electricity: { icon: "bolt", blurb: "Grid electricity at home" },
  cooking_gas: { icon: "flame", blurb: "LPG refills and PNG" },
  waste: { icon: "leaf", blurb: "Household waste to landfill" },
};

function Confidence({ d }: { d: Dashboard["current"] }) {
  const s = d.provenance_share;
  const parts = [
    { k: "measured", v: s.measured, label: "measured" },
    { k: "entered", v: s.entered, label: "entered" },
    { k: "assumed", v: s.assumed, label: "assumed / predicted" },
  ];
  const level = s.measured + s.entered >= 0.75 && d.predicted_share < 0.1 ? "High" : s.measured + s.entered >= 0.4 ? "Medium" : "Low";
  return (
    <div>
      <div className="flex items-center justify-between text-[12px] text-[#c5d2c3]">
        <span>Data confidence</span><span className="font-semibold text-[#f3eee0]">{level}</span>
      </div>
      <div className="mt-1.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
        {parts.map((p) => p.v > 0 && <span key={p.k} className="h-full" style={{ width: `${p.v * 100}%`, background: p.k === "measured" ? "#d4ead0" : p.k === "entered" ? "#8fbf9c" : "#4f7f61" }} />)}
      </div>
      <p className="mt-1.5 text-[11px] text-[#a9bba9]">{parts.filter((p) => p.v > 0).map((p) => `${pct(p.v)} ${p.label}`).join(" · ")}</p>
    </div>
  );
}

/** "What this looks like", using only factors already in the app's table (the formula is in each tooltip). */
function Equivalents({ kgv, factors }: { kgv: number; factors: Factor[] }) {
  const f = (id: string) => factors.find((x) => x.id === id);
  const car = f("car_petrol_hatchback_lt1400"), grid = f("grid_india_fy2025_26"), lpg = f("fuel_lpg");
  const items = [
    car && { v: kgv / car.value, unit: "km", what: "alone in a petrol hatchback", how: `${kgv.toFixed(2)} kg ÷ ${car.value} ${car.unit}` },
    grid && { v: kgv / grid.value, unit: "kWh", what: "of grid electricity", how: `${kgv.toFixed(2)} kg ÷ ${grid.value} ${grid.unit} (CEA FY 2025-26)` },
    lpg && { v: kgv / lpg.value, unit: "kg", what: "of LPG burned", how: `${kgv.toFixed(2)} kg ÷ ${lpg.value} ${lpg.unit}` },
  ].filter(Boolean) as { v: number; unit: string; what: string; how: string }[];
  if (!items.length || kgv <= 0) return null;
  return (
    <div className="mt-5">
      <p className="text-[11px] uppercase tracking-[0.2em] text-[#a9bba9]">That's about the same as</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {items.map((i) => (
          <li key={i.unit} title={i.how} className="rounded-full bg-white/[0.07] px-3 py-1 text-[13px] text-[#e9e3d2] ring-1 ring-white/10">
            <span className="font-semibold tabular-nums">{i.v.toLocaleString("en-IN", { maximumFractionDigits: i.v < 10 ? 1 : 0 })} {i.unit}</span> {i.what}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Hero({ d, dash, factors }: { d: Dashboard["current"]; dash: Dashboard; factors: Factor[] }) {
  const base = dash.baseline_kg;
  const diff = base ? (d.total_kg - base) / base : null;
  const word = d.window.view === "daily" ? "Today's footprint" : d.window.view === "weekly" ? "This week" : "This month";
  // The aura: calm green below your own baseline, warm amber above it, champagne when there is no baseline yet.
  const aura = diff === null ? "#d4b67a" : diff <= -0.02 ? "#7cc49a" : diff >= 0.02 ? "#e0a25a" : "#c9d6a2";
  const mood = diff === null ? "Building your baseline" : diff <= -0.02 ? "Calm aura: below your usual" : diff >= 0.02 ? "Warm aura: above your usual" : "Steady aura: right on your usual";
  return (
    <section className="hero grain relative overflow-hidden rounded-[28px] p-6 shadow-[var(--shadow-lift)] sm:p-8" aria-labelledby="fp-title">
      <div aria-hidden className="aura pointer-events-none absolute -left-24 -top-16 h-[28rem] w-[28rem] rounded-full blur-2xl" style={{ background: `radial-gradient(circle, ${aura}b3 0%, ${aura}55 35%, ${aura}14 60%, transparent 72%)` }} />
      <Leaves count={9} />
      <div className="relative grid gap-6 sm:grid-cols-[1.4fr_1fr] sm:items-end">
        <div>
          <p id="fp-title" className="text-[12px] font-semibold uppercase tracking-[0.24em] text-[#d4b67a]">{word}</p>
          <p className="mt-1 text-sm text-[#b9c6b8]">{d.window.label}</p>
          <p className="mt-4 font-serif text-[64px] leading-none tracking-tight text-[#f6f0e1] sm:text-[80px]">
            <CountUp value={d.total_kg} format={(x) => x.toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} />
            <span className="ml-2 font-sans text-xl font-normal text-[#c5d2c3]">kg CO₂e</span>
          </p>
          <p className="mt-2 text-sm text-[#c5d2c3]">likely {kg(d.low)} – {kg(d.high)} (illustrative range)</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-sm text-[#f3eee0]">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: aura, boxShadow: `0 0 10px ${aura}` }} />{mood}
            </span>
            {diff !== null && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-sm text-[#f3eee0]">
                <span aria-hidden>{diff <= 0 ? "↓" : "↑"}</span>{pct(Math.abs(diff))} vs baseline <span className="text-[#a9bba9]">({kg(base!)})</span>
              </span>
            )}
          </div>
          <Equivalents kgv={d.total_kg} factors={factors} />
        </div>
        <div className="rounded-2xl bg-black/15 p-4 ring-1 ring-white/10 backdrop-blur-sm">
          <Confidence d={d} />
          {d.predicted_share > 0 && <p className="mt-3 text-[11px] text-[#e6cf9c]">{pct(d.predicted_share)} is predicted from your latest month: add this period's bills to firm it up.</p>}
          <p className="mt-3 text-[11px] text-[#a9bba9]">Baseline: {dash.baseline_note}.</p>
        </div>
      </div>
    </section>
  );
}

function CategoryTile({ c, trend, onOpen, children }: { c: CategoryResult; trend: number[]; onOpen: () => void; children?: React.ReactNode }) {
  const meta = CAT_META[c.key];
  return (
    <article className="surface rise flex flex-col rounded-3xl p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name={meta.icon} size={17} /></span>
          <div><h3 className="font-medium leading-tight">{c.label}</h3><p className="text-xs text-muted">{meta.blurb}</p></div>
        </div>
        <StatusPill s={c.status} />
      </div>
      <div className="mt-4 flex items-end justify-between gap-3">
        <p className="font-serif text-[34px] leading-none tabular-nums"><CountUp value={c.kg} format={(x) => kg(x).replace(" kg", "")} /><span className="ml-1 font-sans text-sm text-muted">{kg(c.kg).endsWith("t") ? "" : "kg"}</span></p>
        <Sparkline values={trend} label={`${c.label} over the last periods`} />
      </div>
      <p className="mt-2 text-xs text-muted">{c.basis}</p>
      {c.notes.map((n) => <p key={n} className="mt-1 text-xs text-muted">{n}</p>)}
      {children}
      {c.lines.length > 0 && <button onClick={onOpen} className="mt-3 self-start text-xs font-medium text-accent underline-offset-4 hover:underline">How this is calculated</button>}
    </article>
  );
}

export default function Home() {
  const { user } = useAuth();
  const [view, setView] = useState<View>("daily");
  const [day, setDay] = useState(isoDay(new Date()));
  const [d, setD] = useState<Dashboard | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const [factors, setFactors] = useState<Factor[]>([]);
  const [checks, setChecks] = useState<CheckDay | null>(null);
  const [chips, setChips] = useState<Awaited<ReturnType<typeof daily.home>>["chips"] | null>(null);
  useEffect(() => { daily.home().then((h) => setChips(h.chips)).catch(() => undefined); }, []);
  useEffect(() => { if (view === "daily") daily.day(day).then(setChecks).catch(() => setChecks(null)); }, [view, day]);
  const onCheck = (d: CheckDay) => { setChecks(d); load(); };
  useEffect(() => { api.factors().then((x) => setFactors(x.factors)).catch(() => undefined); }, []);

  const load = useCallback(() => { me.dashboard(view, day).then(setD).catch((e: Error) => setErr(e.message)); }, [view, day]);
  useEffect(() => { load(); }, [load]);

  const step = (n: number) => {
    if (view !== "monthly") return setDay(addDays(day, view === "daily" ? n : 7 * n));
    const [y, m] = day.split("-").map(Number);
    setDay(isoDay(new Date(y, m - 1 + n, 1)));
  };

  if (err) return <p className="p-10 text-center text-warn" role="alert">Could not load your dashboard: {err}</p>;
  if (!d) return <div className="space-y-4 p-6 sm:p-8"><div className="h-64 animate-pulse rounded-[28px] bg-panel-2" /><div className="grid gap-4 sm:grid-cols-2"><div className="h-40 animate-pulse rounded-3xl bg-panel-2" /><div className="h-40 animate-pulse rounded-3xl bg-panel-2" /></div></div>;

  if (!d.has_data) return (
    <main className="px-4 pb-24 pt-10 sm:px-8">
      <ImportReview onSaved={load} />
      <div className="hero grain relative overflow-hidden rounded-[28px] p-8 text-center sm:p-12">
        <Leaves count={10} />
        <div className="relative mx-auto max-w-lg">
          <div className="mx-auto w-40"><GardenArt stage={0} size={160} sky={false} /></div>
          <h1 className="mt-4 font-serif text-4xl text-[#f6f0e1]">Welcome, {user?.name}</h1>
          <p className="mt-3 text-[#c5d2c3]">Add your first electricity bill, LPG refill or a common route, and your footprint appears here.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/inputs" className="rounded-full bg-[#f6f0e1] px-5 py-2.5 text-sm font-medium text-forest">Add my first inputs</Link>
            <button disabled={loadingSample} onClick={() => { setLoadingSample(true); me.loadSample().then(load).finally(() => setLoadingSample(false)); }}
              className="rounded-full px-5 py-2.5 text-sm text-[#f6f0e1] ring-1 ring-white/30 hover:bg-white/10">Explore with sample data</button>
          </div>
          <p className="mt-4 text-xs text-[#a9bba9]">Sample data is clearly marked and can be cleared in Settings.</p>
        </div>
      </div>
    </main>
  );

  const cur = d.current;
  const trendOf = (k: string) => [...d.trend.map((t) => t.by_category[k] ?? 0), cur.categories.find((c) => c.key === k)?.kg ?? 0];
  const today = isoDay(new Date());

  return (
    <main className="px-4 pb-24 sm:px-8">
      {d.is_sample && <p role="note" className="mt-4 rounded-full bg-warn/10 px-4 py-1.5 text-center text-xs tracking-wide text-warn">SAMPLE DATA: a made-up student profile for demonstration, not real data.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-6">
        <div>
          <Kicker>Personal</Kicker>
          <h1 className="mt-1 font-serif text-3xl tracking-tight sm:text-4xl">Good {new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, {user?.name.split(" ")[0]}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Time period" value={view} onChange={setView}
            options={[{ value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }]} />
          <div className="flex items-center rounded-full bg-panel ring-1 ring-line">
            <button onClick={() => step(-1)} aria-label="Previous period" className="rounded-full p-2 text-muted hover:text-text"><Icon name="back" size={16} /></button>
            <button onClick={() => setDay(today)} className="px-1 text-xs text-muted hover:text-text" disabled={day === today}>{day === today ? "Today" : dayLabel(day)}</button>
            <button onClick={() => step(1)} aria-label="Next period" className="rounded-full p-2 text-muted hover:text-text"><Icon name="chevron" size={16} /></button>
          </div>
        </div>
      </div>

      <ImportReview onSaved={load} />

      <BillAlerts />
      <div className="mt-6 grid gap-5 lg:grid-cols-[1.55fr_1fr]">
        <Hero d={cur} dash={d} factors={factors} />
        <section className="surface flex flex-col items-center justify-between rounded-[28px] p-5" aria-labelledby="garden-title">
          <div className="flex w-full items-center justify-between">
            <h2 id="garden-title" className="font-serif text-xl">EcoGarden</h2>
            <Link to="/garden" className="text-xs text-accent underline-offset-4 hover:underline">Open</Link>
          </div>
          <div className="w-full max-w-[240px]"><GardenArt stage={targets?.garden.stage ?? 0} progress={targets?.garden.progress ?? 0} size={240} interactive streak={targets?.points.streak_days ?? 0} /></div>
          {targets && (
            <div className="w-full">
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-medium">{targets.garden.name}</span>
                <span className="tabular-nums text-muted"><CountUp value={targets.points.total} format={(x) => Math.round(x).toLocaleString("en-IN")} /> EcoPoints</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-2"><div className="h-full rounded-full bg-champagne transition-all duration-700" style={{ width: `${targets.garden.progress * 100}%` }} /></div>
              <p className="mt-1.5 text-[11px] text-muted">{targets.garden.next_at ? `${targets.garden.next_at - targets.points.total} points to the next stage` : "Fully grown"} · points are not carbon savings</p>
            </div>
          )}
        </section>
      </div>

      <section className="surface mt-5 rounded-[28px] p-5 sm:p-6" aria-labelledby="targets-title">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <Kicker>Recommended for {day === today ? "today" : dayLabel(day)}</Kicker>
            <h2 id="targets-title" className="mt-1 font-serif text-2xl">Your daily targets</h2>
          </div>
          <p className="max-w-sm text-xs text-muted">Picked from your own routes and bills. Savings are engine estimates, not measurements.</p>
        </div>
        <GoalStrip day={day} />
        <DailyTargets day={day} onPoints={setTargets} />
      </section>

      <div className="mt-10 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-serif text-2xl">Where it comes from</h2>
        {view === "daily" && checks?.has_home && day <= today && (
          <button onClick={() => daily.asUsual(day).then(onCheck)} className="inline-flex items-center gap-1.5 rounded-full bg-cta px-4 py-2 text-sm font-medium text-cta-ink shadow-[var(--shadow-soft)] transition hover:brightness-110">
            <Icon name="check" size={15} /> Today was as usual</button>
        )}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {cur.categories.map((c) => (
          <CategoryTile key={c.key} c={c} trend={trendOf(c.key)}
            onOpen={() => setDetail({ kind: "lines", title: c.label, period: cur.window.label, lines: c.lines })}>
            {c.key === "travel" && view === "daily" && (
              <div className="mt-4 rounded-2xl bg-panel-2/60 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Common routes · {dayLabel(day)}</p>
                <RoutesToday day={day} journeys={cur.journeys} onChange={load} />
              </div>
            )}
            {c.key !== "travel" && view === "daily" && checks && chips && (
              <div className="mt-4 rounded-2xl bg-panel-2/60 p-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Check in · {dayLabel(day)}</p>
                {checks.has_home ? <CheckInChips cat={c.key as "electricity" | "cooking_gas" | "waste"} data={checks} day={day} chips={chips} onChange={onCheck} /> : <NoRoutine />}
              </div>
            )}
            {c.key === "travel" && view !== "daily" && cur.journeys.length > 0 && (
              <p className="mt-3 text-xs text-muted">{cur.journeys.length} scheduled journeys in this period. Switch to Daily to confirm or correct them.</p>
            )}
          </CategoryTile>
        ))}
      </div>

      <div className="mt-8 flex flex-wrap gap-3">
        <Link to="/inputs" className={btnPrimary}><Icon name="plus" size={16} /> Add inputs</Link>
        <Link to="/simulate" className={btnGhost}><Icon name="sliders" size={16} /> Try a what-if</Link>
      </div>
      {detail && <DetailPanel detail={detail} onClose={() => setDetail(null)} />}
    </main>
  );
}
