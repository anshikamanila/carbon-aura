import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import type { CampusPrediction, EmissionLine, RoomResult } from "../types";
import { CATEGORY_LABEL, kg, pct } from "../format";
import { ProvenanceBadge, SampleBanner } from "../components/Badges";
import { DetailPanel, type Detail } from "../components/DetailPanel";
import { ShareBar } from "../components/ShareBar";
import { Card, PageHeader } from "../components/ui";

// Same validated brass ramp as the provenance bar: brightest = highest CO2 third.
const TIERS = [
  { label: "Highest third", color: "var(--ramp-1)" },
  { label: "Middle third", color: "var(--ramp-2)" },
  { label: "Lowest third", color: "var(--ramp-3)" },
];
const tier = (rank: number, n: number) => TIERS[Math.min(2, Math.floor(((rank - 1) / n) * 3))];

function LineButton({ line, onOpen }: { line: EmissionLine; onOpen: (l: EmissionLine) => void }) {
  return (
    <button onClick={() => onOpen(line)} className="tabular-nums underline decoration-line underline-offset-4 hover:decoration-accent">
      {kg(line.kg)}
    </button>
  );
}

function MeasureCell({ roomId, loadId, onSaved }: { roomId: string; loadId: string; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [w, setW] = useState("");
  const [err, setErr] = useState<string | null>(null);
  if (!editing) return <button onClick={() => setEditing(true)} className="text-accent underline">Measured it?</button>;
  return (
    <form className="flex items-center gap-1" onSubmit={(e) => {
      e.preventDefault();
      api.measure(roomId, loadId, Number(w)).then(onSaved).catch((x: Error) => setErr(x.message));
    }}>
      <input autoFocus type="number" min={1} step="any" value={w} onChange={(e) => setW(e.target.value)} aria-label="Measured watts"
        className="w-16 rounded border border-line bg-ink px-1 py-0.5" placeholder="W" />
      <button type="submit" disabled={!(Number(w) > 0)} className="rounded border border-line px-1.5 py-0.5 disabled:opacity-40">Save</button>
      {err && <span className="text-warn">{err}</span>}
    </form>
  );
}

function RoomRow({ r, n, max, onOpen, onChanged }: { r: RoomResult; n: number; max: number; onOpen: (l: EmissionLine) => void; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const t = tier(r.rank, n);
  return (
    <li>
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="grid w-full grid-cols-[2rem_1fr_auto] items-center gap-3 py-3 text-left">
        <span className="text-sm text-muted tabular-nums">{r.rank}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm">{r.name}</span>
          <span className="mt-1.5 block h-1.5 rounded-full bg-line">
            <span className="block h-1.5 rounded-full" style={{ width: `${(r.kg / max) * 100}%`, background: t.color }} />
          </span>
        </span>
        <span className="text-right tabular-nums">
          <span className="block text-sm">{kg(r.kg)}</span>
          <span className="block text-[11px] text-muted">{Math.round(r.kwh).toLocaleString("en-IN")} kWh</span>
        </span>
      </button>
      {open && (
        <div className="mb-4 ml-8 overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[40rem] text-left text-xs">
            <thead className="text-muted">
              <tr><th className="p-2 font-normal">Load</th><th className="p-2 font-normal">Count × watts</th><th className="p-2 font-normal">Schedule</th><th className="p-2 text-right font-normal">kWh/yr</th><th className="p-2 text-right font-normal">CO2e/yr</th><th className="p-2 font-normal">Meter reading</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {r.loads.map((l) => {
                return (
                  <tr key={l.load_id}>
                    <td className="p-2">{l.label}</td>
                    <td className="p-2">
                      {l.count} × {l.watts} W{" "}
                      <span className="ml-1 inline-flex gap-1 align-middle"><ProvenanceBadge p={l.line.provenance} />
                        {l.line.flags.includes("unverified_wattage") && <span className="text-[11px] text-warn" title="Catalog wattage, not measured or sourced">! unverified W</span>}</span>
                    </td>
                    <td className="p-2 text-muted">{l.hours_per_day} h/day × {l.days} days</td>
                    <td className="p-2 text-right tabular-nums">{Math.round(l.kwh).toLocaleString("en-IN")}</td>
                    <td className="p-2 text-right"><LineButton line={l.line} onOpen={onOpen} /></td>
                    <td className="p-2">{l.line.provenance === "measured" ? <span className="text-muted">±{pct(l.line.band)}</span>
                      : <MeasureCell roomId={r.id} loadId={l.load_id} onSaved={onChanged} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </li>
  );
}

export default function CampusPage() {
  const [p, setP] = useState<CampusPrediction | null>(null);
  const [name, setName] = useState("");
  const [year, setYear] = useState("");
  const [isSample, setIsSample] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);

  const load = () => Promise.all([api.campus(), api.predict()])
    .then(([c, pred]) => { setName(c.campus.name); setYear(c.campus.year_label); setIsSample(c.is_sample); setP(pred); })
    .catch((e: Error) => setErr(e.message));
  useEffect(() => { load(); }, []);

  if (err) return <p className="p-8 text-center text-warn">Could not load the campus: {err}</p>;
  if (!p) return <p className="p-8 text-center text-muted">Loading…</p>;
  const s = p.summary;
  const max = p.rooms[0]?.kg || 1;
  const open = (line: EmissionLine) => setDetail({ kind: "line", line });

  return (
    <>
      {isSample && <SampleBanner edited={false} what="campus" />}
      <main className="mx-auto max-w-5xl px-4 pb-24">
        <PageHeader kicker="Campus mode" title={name}>Predicted from rooms, appliances and schedules · {year}</PageHeader>

        <section className="mt-6 grid gap-4 md:grid-cols-3">
          <Card>
            <p className="text-xs uppercase tracking-wider text-muted">Predicted per year</p>
            <p className="mt-2 font-serif text-4xl">{kg(s.total_kg)}</p>
            <p className="mt-1 text-sm text-muted">CO2e · illustrative range {kg(s.low)} to {kg(s.high)}</p>
          </Card>
          <Card>
            <p className="text-xs uppercase tracking-wider text-muted">Electricity</p>
            <p className="mt-2 font-serif text-4xl">{Math.round(p.kwh).toLocaleString("en-IN")} <span className="text-base">kWh</span></p>
            <p className="mt-1 text-sm text-muted">Scope 2: {kg(p.by_scope["2"] ?? 0)} ({pct((p.by_scope["2"] ?? 0) / s.total_kg)})</p>
          </Card>
          <Card>
            <p className="text-xs uppercase tracking-wider text-muted">Fuel burned on site (scope 1)</p>
            <ul className="mt-2 space-y-1 text-sm">
              {p.site_lines.map((l) => (
                <li key={l.activity_id} className="flex justify-between gap-2"><span>{l.label}</span><LineButton line={l} onOpen={open} /></li>
              ))}
            </ul>
          </Card>
        </section>

        <section className="mt-6 rounded-xl border border-line px-4 py-3">
          <p className="mb-2 text-xs text-muted">How solid is this prediction? Share of CO2e by input type. Every catalog wattage is assumed until someone measures it.</p>
          <ShareBar share={s.provenance_share} />
        </section>

        <section className="mt-10 grid gap-10 md:grid-cols-[1.6fr_1fr]">
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-serif text-2xl">Rooms by predicted CO2e</h2>
              <Link to="/campus/simulator" className="text-sm text-accent underline">Try the simulator →</Link>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              {TIERS.map((t) => <span key={t.label} className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: t.color }} />{t.label}</span>)}
            </div>
            <ul className="mt-3 divide-y divide-line border-y border-line">
              {p.rooms.map((r) => <RoomRow key={r.id} r={r} n={p.rooms.length} max={max} onOpen={open} onChanged={load} />)}
            </ul>
            <p className="mt-2 text-xs text-muted">Tap a room for its loads and schedule; tap any CO2e figure for the formula. Enter a meter reading to replace an assumed wattage: the load turns "measured" and its range narrows (±30% → ±5%).</p>
          </div>
          <div>
            <h2 className="font-serif text-2xl">By load type</h2>
            <ul className="mt-4 space-y-3">
              {s.by_category.map((c) => (
                <li key={c.category}>
                  <div className="flex justify-between text-sm"><span>{CATEGORY_LABEL[c.category] ?? c.category}</span><span className="tabular-nums">{kg(c.kg)}</span></div>
                  <div className="mt-1 h-1.5 rounded-full bg-line"><div className="h-1.5 rounded-full bg-accent" style={{ width: `${c.share * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
      <DetailPanel detail={detail} onClose={() => setDetail(null)} />
    </>
  );
}
