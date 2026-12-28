import { useEffect, useState } from "react";
import { me } from "../../api";
import { DailyTargets } from "../../components/DailyTargets";
import { GardenArt } from "../../components/GardenArt";
import { CountUp, Kicker, PageTitle, isoDay } from "../../components/kit";
import type { Targets } from "../../types";

export default function GardenPage() {
  const [t, setT] = useState<Targets | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { me.targets().then(setT).catch((e: Error) => setErr(e.message)); }, []);
  if (err) return <p role="alert" className="p-10 text-center text-warn">Could not load your garden: {err}</p>;
  if (!t) return <div className="p-8"><div className="h-96 animate-pulse rounded-3xl bg-panel-2" /></div>;
  const g = t.garden;
  const r = t.rules;
  return (
    <main className="px-4 pb-24 sm:px-8">
      <PageTitle kicker="Personal" title="EcoGarden">Your garden grows with EcoPoints from daily targets. Points reward consistency; they are not carbon or water savings.</PageTitle>
      <div className="mt-8 grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <section className="surface overflow-hidden rounded-[28px]" aria-label="Your garden">
          <div className="relative p-3">
            <GardenArt stage={g.stage} progress={g.progress} size={720} interactive streak={t.points.streak_days} />
            <p className="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-black/35 px-3 py-1 text-xs text-[#f6f0e1] backdrop-blur-sm">Tap the garden to water it</p>
          </div>
          <div className="px-6 pb-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><Kicker>Stage {g.stage + 1} of {t.stages.length}</Kicker><p className="mt-1 font-serif text-3xl">{g.name}</p></div>
              <p className="font-serif text-3xl tabular-nums"><CountUp value={t.points.total} format={(x) => Math.round(x).toLocaleString("en-IN")} /> <span className="font-sans text-sm text-muted">EcoPoints</span></p>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-panel-2" role="progressbar" aria-valuenow={Math.round(g.progress * 100)} aria-valuemax={100} aria-label="Progress to the next stage">
              <div className="h-full rounded-full bg-gradient-to-r from-[var(--color-sage)] to-[var(--color-champagne)] transition-all duration-700" style={{ width: `${g.progress * 100}%` }} />
            </div>
            <p className="mt-2 text-sm text-muted">{g.next_at ? `${g.next_at - t.points.total} points until ${t.stages[g.stage + 1].name}: ${t.stages[g.stage + 1].unlock.toLowerCase()}.` : "Your garden is fully grown."} {t.points.streak_days > 1 && `${t.points.streak_days}-day streak.`}</p>
          </div>
        </section>
        <div className="space-y-5">
          <section className="surface rounded-[28px] p-5 sm:p-6">
            <Kicker>Today</Kicker><h2 className="mt-1 font-serif text-2xl">Grow it</h2>
            <div className="mt-4"><DailyTargets day={isoDay(new Date())} onPoints={setT} /></div>
          </section>
          <section className="surface rounded-[28px] p-5 sm:p-6">
            <Kicker>Growth stages</Kicker>
            <ol className="mt-4 space-y-2">
              {t.stages.map((s, i) => (
                <li key={s.name} className={`flex items-center gap-3 rounded-2xl px-3 py-2 ${i <= g.stage ? "" : "opacity-55"}`}>
                  <span className={`grid h-7 w-7 place-items-center rounded-full text-xs font-semibold ${i <= g.stage ? "bg-accent text-ink" : "bg-panel-2 text-muted"}`}>{i + 1}</span>
                  <span className="flex-1"><span className="block text-sm font-medium">{s.name}</span><span className="block text-xs text-muted">{s.unlock}</span></span>
                  <span className="text-xs tabular-nums text-muted">{s.points} pts</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
      <section className="surface mt-5 rounded-[28px] p-5 sm:p-6" aria-labelledby="journey">
        <Kicker>Your garden's journey</Kicker>
        <h2 id="journey" className="mt-1 font-serif text-2xl">Collect every stage</h2>
        <div className="no-scrollbar -mx-2 mt-4 flex snap-x gap-3 overflow-x-auto px-2 pb-2">
          {t.stages.map((s, i) => {
            const got = i <= g.stage;
            return (
              <figure key={s.name} className={`w-40 shrink-0 snap-start rounded-2xl p-2 ring-1 transition ${i === g.stage ? "bg-accent-soft ring-accent" : "bg-panel-2/50 ring-line"}`}>
                <div className={got ? "" : "opacity-35 grayscale"}><GardenArt stage={i} progress={0.6} size={150} /></div>
                <figcaption className="mt-2 px-1 text-xs">
                  <span className="flex items-center justify-between font-medium">{s.name}{got ? <span className="text-accent">✓</span> : <span className="text-muted">{s.points} pts</span>}</span>
                  <span className="text-muted">{got ? s.unlock : "Locked"}</span>
                </figcaption>
              </figure>
            );
          })}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[
            { on: t.points.streak_days >= 3, icon: "🐞", title: "Ladybird visitor", how: "keep a 3-day streak" },
            { on: g.stage >= 3, icon: "🦋", title: "Butterflies", how: "reach Sapling" },
            { on: new Date().getHours() >= 20 || new Date().getHours() < 5, icon: "✨", title: "Fireflies", how: "visit after 8 pm" },
          ].map((v) => (
            <div key={v.title} className={`flex items-center gap-3 rounded-2xl p-3 ring-1 ${v.on ? "bg-accent-soft ring-accent/40" : "bg-panel-2/40 ring-line"}`}>
              <span className={`text-2xl ${v.on ? "float-y" : "grayscale opacity-50"}`} aria-hidden>{v.icon}</span>
              <span className="text-sm"><span className="block font-medium">{v.title}</span><span className="text-xs text-muted">{v.on ? "In your garden now" : `Appears when you ${v.how}`}</span></span>
            </div>
          ))}
        </div>
      </section>

      <section className="surface mt-5 grid gap-6 rounded-[28px] p-5 sm:grid-cols-2 sm:p-6">
        <div>
          <Kicker>How points work</Kicker>
          <ul className="mt-3 space-y-1.5 text-sm text-muted">
            <li>{String(r.points_per_completed_target)} points for each target you complete.</li>
            <li>+{String(r.all_targets_bonus)} when you finish all of a day's targets (at least {String(r.min_targets)}).</li>
            <li>+{String(r.streak_bonus_per_day)} per day of streak, up to {String(r.streak_bonus_max_days)} days.</li>
            <li>A missed day only pauses the streak bonus. Points are never taken away.</li>
          </ul>
          <p className="mt-3 text-xs text-muted">{t.note}</p>
        </div>
        <div>
          <Kicker>Recent points</Kicker>
          {t.points.breakdown.length ? <ul className="mt-3 space-y-1.5 font-mono text-xs text-muted">{t.points.breakdown.map((b) => <li key={b}>{b}</li>)}</ul>
            : <p className="mt-3 text-sm text-muted">Complete a daily target to earn your first points.</p>}
        </div>
      </section>
    </main>
  );
}
