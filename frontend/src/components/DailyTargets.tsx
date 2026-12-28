import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { daily, me } from "../api";
import { kg } from "../format";
import type { Targets } from "../types";
import { CountUp, btnPrimary, isoDay } from "./kit";
import { Icon } from "./Icon";

const CAT_ICON: Record<string, string> = { travel: "route", electricity: "bolt", cooking_gas: "flame", waste: "leaf" };

/** Suggested daily targets → choose 3–5 → a checklist. Ticking one off earns EcoPoints (app rules, not carbon). */
export function DailyTargets({ day, onPoints }: { day: string; onPoints?: (t: Targets) => void }) {
  const [t, setT] = useState<Targets | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pop, setPop] = useState<{ id: number; n: number } | null>(null);
  const [ai, setAi] = useState<{ order: string[]; notes: Record<string, string> } | null>(null);
  const isToday = day <= isoDay(new Date());

  useEffect(() => {
    setT(null); setErr(null);
    setAi(null);
    me.targets(day).then((x) => { setT(x); onPoints?.(x); setPicked(x.selected.map((s) => s.target_key)); setEditing(x.selected.length === 0); })
      .catch((e: Error) => setErr(e.message));
    // Personal order and a few words, learned from what you pick, finish and what your bills confirmed (quietly, if AI is on).
    daily.aiOrder(day).then((r) => { if (r.source !== "engine") setAi(r); }).catch(() => undefined);
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <p role="alert" className="text-sm text-warn">Could not load targets: {err}</p>;
  if (!t) return <div className="h-48 animate-pulse rounded-2xl bg-panel-2" />;
  const min = Number(t.rules.min_targets), max = Number(t.rules.max_targets);

  const save = () => {
    setErr(null);
    me.chooseTargets(day, picked).then((x) => { setT(x); onPoints?.(x); setEditing(false); }).catch((e: Error) => setErr(e.message));
  };
  const toggle = (id: number, done: boolean) => {
    me.complete(id, done).then((x) => {
      setT(x); onPoints?.(x);
      if ((x.points_delta ?? 0) > 0) { setPop({ id, n: x.points_delta! }); setTimeout(() => setPop(null), 1400); window.dispatchEvent(new Event("cl:points")); }
    }).catch((e: Error) => setErr(e.message));
  };

  if (editing) {
    if (t.suggestions.length < min) return (
      <p className="text-sm text-muted">Add a month of inputs or a common route first; suggestions are worked out from your own data.
        {" "}<Link to="/inputs" className="text-accent underline">Go to Inputs</Link></p>
    );
    return (
      <div>
        <p className="text-sm text-muted">Pick {min}–{max} for today. Ranked by the engine's estimate for your routes and bills.</p>
        <ul className="mt-3 space-y-2">
          {(ai ? [...t.suggestions].sort((a, b) => ai.order.indexOf(a.target_key) - ai.order.indexOf(b.target_key)) : t.suggestions).map((s) => {
            const on = picked.includes(s.target_key);
            return (
              <li key={s.target_key}>
                <button onClick={() => setPicked(on ? picked.filter((k) => k !== s.target_key) : picked.length < max ? [...picked, s.target_key] : picked)}
                  aria-pressed={on}
                  className={`flex w-full items-start gap-3 rounded-2xl border px-3.5 py-3 text-left transition ${on ? "border-accent bg-accent-soft" : "border-line bg-panel hover:border-accent/60"}`}>
                  <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border ${on ? "border-accent bg-accent text-ink" : "border-line"}`}>
                    {on && <Icon name="check" size={13} />}
                  </span>
                  <span className="flex-1">
                    <span className="block text-[14px] leading-snug">{s.label}</span>
                    {ai?.notes[s.target_key] && <span className="mt-0.5 block text-xs text-accent"><span aria-hidden>✦ </span>{ai.notes[s.target_key]}</span>}
                    <span className="mt-0.5 block text-xs text-muted" title={s.basis}>
                      ~{kg(s.est_kg)} CO₂e est. · {s.quality}{s.done_last_7 ? ` · done ${s.done_last_7}× this week` : ""}
                    </span>
                  </span>
                  <Icon name={CAT_ICON[s.category] ?? "sparkle"} size={16} className="mt-0.5 text-muted" />
                </button>
              </li>
            );
          })}
        </ul>
        {err && <p role="alert" className="mt-2 text-sm text-warn">{err}</p>}
        <div className="mt-4 flex items-center gap-3">
          <button className={btnPrimary} disabled={picked.length < min} onClick={save}>Set {picked.length || ""} targets</button>
          <span className="text-xs text-muted">{picked.length < min ? `Choose ${min - picked.length} more` : `${picked.length} of up to ${max}`}</span>
        </div>
      </div>
    );
  }

  const done = t.selected.filter((s) => s.completed).length;
  return (
    <div>
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-panel-2" role="progressbar" aria-valuenow={done} aria-valuemax={t.selected.length} aria-label="Targets done">
        <div className="h-full rounded-full bg-accent transition-all duration-700" style={{ width: `${(done / Math.max(1, t.selected.length)) * 100}%` }} />
      </div>
      <ul className="space-y-2">
        {t.selected.map((s) => (
          <li key={s.id} className="relative">
            <button onClick={() => toggle(s.id, !s.completed)} disabled={!isToday} aria-pressed={s.completed}
              className={`group flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-all duration-300 ${s.completed ? "border-transparent bg-accent-soft" : "border-line bg-panel hover:border-accent/60"}`}>
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 transition-all duration-300 ${s.completed ? "scale-105 border-accent bg-accent text-ink" : "border-line group-hover:border-accent"}`}>
                {s.completed && <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path className="check-draw" d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>}
              </span>
              <span className="flex-1">
                <span className={`block text-[14px] leading-snug transition-colors ${s.completed ? "text-muted line-through decoration-accent/50" : ""}`}>{s.label}</span>
                <span className="block text-xs text-muted">{s.est_kg > 0 ? `~${kg(s.est_kg)} CO₂e estimated, not measured` : "saving not estimated"}</span>
              </span>
              <span className="text-xs font-semibold text-champagne">+{String(t.rules.points_per_completed_target)}</span>
            </button>
            {pop?.id === s.id && <span aria-live="polite" className="points-pop pointer-events-none absolute -top-2 right-4 rounded-full bg-champagne px-2 py-0.5 text-xs font-bold text-[#fffaf0]">+{pop.n} EcoPoints</span>}
          </li>
        ))}
      </ul>
      {err && <p role="alert" className="mt-2 text-sm text-warn">{err}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span><CountUp value={t.points.today} format={(x) => Math.round(x).toString()} /> points today · {t.points.streak_days}-day streak</span>
        {isToday && <button onClick={() => setEditing(true)} className="text-accent underline-offset-4 hover:underline">Change targets</button>}
      </div>
    </div>
  );
}
