import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { Appliance, Campus, CampusChange, CampusComparison } from "../types";
import { debounced, kg, pct } from "../format";
import { SampleBanner } from "../components/Badges";
import { Card, PageHeader } from "../components/ui";

type Override = { count?: number; hours?: number };

export default function Simulator() {
  const [campus, setCampus] = useState<Campus | null>(null);
  const [catalog, setCatalog] = useState<Record<string, Appliance>>({});
  const [acHours, setAcHours] = useState<number | null>(null);      // null = leave as is
  const [fanPct, setFanPct] = useState(100);
  const [led, setLed] = useState(false);
  const [roomId, setRoomId] = useState("");
  const [over, setOver] = useState<Record<string, Override>>({});  // key room:load
  const [cmp, setCmp] = useState<CampusComparison | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.campus().then((c) => {
      setCampus(c.campus);
      setCatalog(Object.fromEntries(c.catalog.map((a) => [a.id, a])));
      setRoomId(c.campus.rooms[0]?.id ?? "");
    }).catch((e: Error) => setErr(e.message));
  }, []);

  const changes = useMemo<CampusChange[]>(() => {
    const ch: CampusChange[] = [];
    if (acHours !== null) ch.push({ op: "set_hours", category: "ac", value: acHours });
    if (fanPct !== 100) ch.push({ op: "scale_hours", category: "fan", value: fanPct / 100 });
    if (led) ch.push({ op: "swap_appliance", category: "lighting", from_appliance: "tube_fluorescent", to_appliance: "led_tube" });
    for (const [key, o] of Object.entries(over)) {
      const [room_id, load_id] = key.split(":");
      if (o.count !== undefined) ch.push({ op: "set_count", room_id, load_id, value: o.count });
      if (o.hours !== undefined) ch.push({ op: "set_hours", room_id, load_id, value: o.hours });
    }
    return ch;
  }, [acHours, fanPct, led, over]);

  useEffect(() => {
    if (!campus) return;
    return debounced((signal) => api.compareCampus(changes, signal).then((r) => { setCmp(r); setErr(null); })
      .catch((e: Error) => { if (e.name !== "AbortError") setErr(e.message); }), 200);
  }, [campus, changes]);

  if (err) return <p className="p-8 text-center text-warn">Simulator error: {err}</p>;
  if (!campus || !cmp) return <p className="p-8 text-center text-muted">Loading…</p>;
  const room = campus.rooms.find((r) => r.id === roomId);
  const maxRoom = Math.max(...cmp.rooms.map((r) => r.baseline_kg), 1);
  const setO = (key: string, patch: Override) => setOver((o) => ({ ...o, [key]: { ...o[key], ...patch } }));
  const reset = () => { setAcHours(null); setFanPct(100); setLed(false); setOver({}); };

  return (
    <>
      <SampleBanner edited={changes.length > 0} what="campus" />
      <main className="mx-auto max-w-5xl px-4 pb-24">
        <PageHeader kicker="Campus what-if" title="Baseline vs proposed">
          Change schedules and equipment; every room and the campus total are recalculated together.
        </PageHeader>

        <section className="mt-6 grid gap-4 md:grid-cols-3">
          <Card>
            <p className="text-xs uppercase tracking-wider text-muted">Baseline</p>
            <p className="mt-2 font-serif text-3xl">{kg(cmp.baseline_kg)}</p>
            <p className="text-xs text-muted">{Math.round(cmp.baseline_kwh).toLocaleString("en-IN")} kWh/yr</p>
          </Card>
          <Card>
            <p className="text-xs uppercase tracking-wider text-muted">Proposed</p>
            <p className="mt-2 font-serif text-3xl">{kg(cmp.scenario_kg)}</p>
            <p className="text-xs text-muted">{Math.round(cmp.scenario_kwh).toLocaleString("en-IN")} kWh/yr</p>
          </Card>
          <Card className={cmp.saved_kg > 0 ? "border-accent/60" : ""}>
            <p className="text-xs uppercase tracking-wider text-muted">Saved per year</p>
            <p className="mt-2 font-serif text-3xl text-accent">{kg(cmp.saved_kg)}</p>
            <p className="text-xs text-muted">{pct(cmp.saved_pct)} of the campus · {Math.round(cmp.baseline_kwh - cmp.scenario_kwh).toLocaleString("en-IN")} kWh</p>
          </Card>
        </section>

        <section className="mt-8 grid gap-8 md:grid-cols-[1fr_1.3fr]">
          <div className="space-y-6">
            <div>
              <div className="flex justify-between text-sm">
                <label htmlFor="ac">AC hours per day, every room</label>
                <span className="tabular-nums text-accent">{acHours === null ? "as now" : `${acHours} h`}</span>
              </div>
              <input id="ac" type="range" min={0} max={24} step={1} value={acHours ?? 8}
                onChange={(e) => setAcHours(Number(e.target.value))} className="mt-2 w-full accent-[var(--color-accent)]" />
              <p className="text-xs text-muted">Server-room ACs run 24 h now; this slider sets all ACs.</p>
            </div>
            <div>
              <div className="flex justify-between text-sm">
                <label htmlFor="fan">Fan running time</label><span className="tabular-nums text-accent">{fanPct}% of now</span>
              </div>
              <input id="fan" type="range" min={40} max={100} step={5} value={fanPct}
                onChange={(e) => setFanPct(Number(e.target.value))} className="mt-2 w-full accent-[var(--color-accent)]" />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={led} onChange={(e) => setLed(e.target.checked)} className="accent-[var(--color-accent)]" />
              Replace fluorescent tubes ({catalog.tube_fluorescent?.watts} W) with LED tubes ({catalog.led_tube?.watts} W)
            </label>

            <div className="border-t border-line pt-5">
              <label className="block text-sm">
                <span className="mb-1 block text-xs text-muted">Edit one room</span>
                <select value={roomId} onChange={(e) => setRoomId(e.target.value)}
                  className="w-full rounded-md border border-line bg-ink px-3 py-2 text-sm">
                  {campus.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
              {room && (
                <table className="mt-3 w-full text-left text-xs">
                  <thead className="text-muted"><tr><th className="py-1 font-normal">Load</th><th className="py-1 font-normal">Count</th><th className="py-1 font-normal">Hours/day</th></tr></thead>
                  <tbody>
                    {room.loads.map((l) => {
                      const key = `${room.id}:${l.id}`;
                      return (
                        <tr key={l.id}>
                          <td className="py-1 pr-2">{catalog[l.appliance_id]?.label}</td>
                          <td className="py-1 pr-2"><input type="number" min={0} aria-label="count" value={over[key]?.count ?? l.count}
                            onChange={(e) => setO(key, { count: Math.max(0, Number(e.target.value)) })}
                            className="w-20 rounded border border-line bg-ink px-2 py-1" /></td>
                          <td className="py-1"><input type="number" min={0} max={24} aria-label="hours" value={over[key]?.hours ?? l.hours_per_day}
                            onChange={(e) => setO(key, { hours: Math.min(24, Math.max(0, Number(e.target.value))) })}
                            className="w-20 rounded border border-line bg-ink px-2 py-1" /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <button onClick={reset} className="rounded-md border border-line px-3 py-1.5 text-sm hover:border-accent">Reset to baseline</button>
          </div>

          <div>
            <h2 className="font-serif text-xl">Rooms, baseline → proposed</h2>
            <p className="mt-1 text-xs text-muted">Outline = baseline; filled = proposed. Sorted by CO2e saved.</p>
            <ul className="mt-4 space-y-3">
              {cmp.rooms.map((r) => (
                <li key={r.id}>
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="truncate">{r.name}</span>
                    <span className="tabular-nums text-muted">{kg(r.baseline_kg)} → <span className="text-text">{kg(r.scenario_kg)}</span>
                      {r.saved_kg > 0.05 && <span className="ml-1 text-accent">−{kg(r.saved_kg)}</span>}</span>
                  </div>
                  <div className="relative mt-1 h-2 rounded-full">
                    <div className="absolute inset-y-0 left-0 rounded-full border border-accent/50" style={{ width: `${(r.baseline_kg / maxRoom) * 100}%` }} />
                    <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${(r.scenario_kg / maxRoom) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted">Wattages and AC duty cycle are unverified catalog placeholders, so treat savings as illustrative.</p>
          </div>
        </section>
      </main>
    </>
  );
}
