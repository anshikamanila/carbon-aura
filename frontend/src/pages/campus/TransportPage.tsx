import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { transport } from "../../api";
import { Icon } from "../../components/Icon";
import { CountUp, Kicker, PageTitle, btnGhost, btnPrimary } from "../../components/kit";
import { kg, pct } from "../../format";
import type { BusRoute, TransportView } from "../../types";
import { field, label } from "../Login";

type Change = { route_id: string; buses?: number; trips_per_day?: number; riders_per_trip?: number; vehicle_type?: "diesel" | "cng" | "electric"; kwh_per_km?: number; km_per_unit?: number };
type Cmp = { baseline: TransportView["result"]; scenario: TransportView["result"]; saved_kg: number; saved_pct: number };

const num = (x: number | null | undefined, d = 2) => (x == null ? "–" : x.toLocaleString("en-IN", { maximumFractionDigits: d }));

function Editor({ view, kind, onSaved }: { view: TransportView; kind: "campus" | "org"; onSaved: (v: TransportView) => void }) {
  const [routes, setRoutes] = useState<BusRoute[]>(view.transport.routes);
  const [msg, setMsg] = useState<string | null>(null);
  const set = (i: number, k: keyof BusRoute, v: string) => {
    const r = [...routes];
    const numeric = !["id", "name", "vehicle_type", "vehicle_label", "ownership", "schedule", "provenance"].includes(k);
    r[i] = { ...r[i], [k]: numeric ? (v === "" ? null : Number(v)) : v };
    setRoutes(r);
  };
  const F = ({ i, k, l, type = "number" }: { i: number; k: keyof BusRoute; l: string; type?: string }) => (
    <label className="block"><span className={label}>{l}</span>
      <input type={type} className={field} value={(routes[i][k] as string | number | null) ?? ""} onChange={(e) => set(i, k, e.target.value)} /></label>
  );
  return (
    <section className="surface mt-5 rounded-[28px] p-5 sm:p-6">
      <Kicker>Administrator</Kicker><h2 className="mt-1 font-serif text-2xl">Edit routes</h2>
      <p className="mt-1 text-sm text-muted">Enter a monthly fuel log when you have one (it becomes "measured"); otherwise the fuel economy is used.</p>
      <div className="mt-5 space-y-5">
        {routes.map((r, i) => (
          <fieldset key={r.id} className="rounded-2xl border border-line p-4">
            <legend className="px-2 text-sm font-medium">{r.name || "New route"}</legend>
            <div className="grid gap-3 sm:grid-cols-4">
              {F({ i, k: "name", l: "Route", type: "text" })}
              <label className="block"><span className={label}>Vehicle</span>
                <select className={field} value={r.vehicle_type} onChange={(e) => set(i, "vehicle_type", e.target.value)}>
                  <option value="diesel">Diesel</option><option value="cng">CNG</option><option value="electric">Electric</option></select></label>
              <label className="block"><span className={label}>Ownership</span>
                <select className={field} value={r.ownership} onChange={(e) => set(i, "ownership", e.target.value)}>
                  <option value="owned">Owned (scope 1/2)</option><option value="contracted">Contracted (scope 3)</option></select></label>
              {F({ i, k: "buses", l: "Buses" })}
              {F({ i, k: "km_per_trip", l: "Km per trip" })}
              {F({ i, k: "trips_per_day", l: "Trips / day / bus" })}
              {F({ i, k: "days_per_month", l: "Days / month" })}
              {F({ i, k: "riders_per_trip", l: "Riders / trip" })}
              {F({ i, k: "seats", l: "Seats" })}
              {F({ i, k: "logged_fuel_per_month", l: `Fuel log / month (${r.vehicle_type === "electric" ? "kWh" : r.vehicle_type === "cng" ? "kg" : "L"})` })}
              {r.vehicle_type === "electric" ? F({ i, k: "kwh_per_km", l: "kWh per km" }) : F({ i, k: "km_per_unit", l: `Km per ${r.vehicle_type === "cng" ? "kg" : "L"}` })}
              {F({ i, k: "schedule", l: "Schedule", type: "text" })}
            </div>
            <button onClick={() => setRoutes(routes.filter((_, k) => k !== i))} className="mt-3 text-xs text-muted hover:text-warn">Remove route</button>
          </fieldset>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap gap-3">
        <button className={btnGhost} onClick={() => setRoutes([...routes, { id: `r${Date.now()}`, name: "", vehicle_type: "diesel", vehicle_label: "Bus", ownership: "owned", buses: 1, km_per_trip: 10, trips_per_day: 2, days_per_month: 22, riders_per_trip: 20, seats: null, km_per_unit: null, kwh_per_km: null, logged_fuel_per_month: null, schedule: "", provenance: "entered" }])}>
          <Icon name="plus" size={16} /> Add route</button>
        <button className={btnPrimary} onClick={() => transport.save(kind, { ...view.transport, routes }).then((v) => { onSaved(v); setMsg("Saved."); }).catch((e: Error) => setMsg(e.message))}>Save routes</button>
        {msg && <span role="status" className="self-center text-sm text-muted">{msg}</span>}
      </div>
    </section>
  );
}

export default function TransportPage({ kind }: { kind: "campus" | "org" }) {
  const [v, setV] = useState<TransportView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [cmp, setCmp] = useState<Cmp | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => { transport.get(kind).then(setV).catch((e: Error) => setErr(e.message)); }, [kind]);
  const list = useMemo(() => Object.values(changes).filter((c) => Object.keys(c).length > 1), [changes]);
  useEffect(() => {
    if (!list.length) { setCmp(null); return; }
    const ctrl = new AbortController();
    const t = setTimeout(() => transport.compare(kind, list, ctrl.signal).then(setCmp).catch(() => undefined), 200);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [list, kind]);

  if (err) return <p role="alert" className="p-10 text-center text-warn">Could not load transport: {err}</p>;
  if (!v) return <div className="p-8"><div className="h-72 animate-pulse rounded-[28px] bg-panel-2" /></div>;
  const r = v.result;
  const scen = cmp ? Object.fromEntries(cmp.scenario.routes.map((x) => [x.id, x])) : {};
  const ch = (id: string, patch: Partial<Change>) => setChanges({ ...changes, [id]: { ...(changes[id] ?? { route_id: id }), ...patch } });
  const who = kind === "campus" ? "students and staff" : "employees";

  return (
    <main className="px-4 pb-24 sm:px-8">
      <PageTitle kicker={kind === "campus" ? "Campus" : "Organization"} title={kind === "campus" ? "Transport" : "Fleet & commuting"}
        right={v.can_edit ? <button className={btnGhost} onClick={() => setEditing(!editing)}>{editing ? "Close editor" : "Edit routes"}</button> : undefined}>
        {v.note}
      </PageTitle>

      <section className="hero grain relative mt-6 overflow-hidden rounded-[28px] p-6 sm:p-8">
        <div className="relative grid gap-5 sm:grid-cols-3">
          <div><p className="text-[12px] uppercase tracking-[0.2em] text-[#d4b67a]">Buses / shuttles</p>
            <p className="mt-2 font-serif text-5xl text-[#f6f0e1]"><CountUp value={r.fleet_kg} format={kg} /></p><p className="text-sm text-[#b9c6b8]">a month · {r.routes.reduce((a, x) => a + x.buses, 0)} vehicles on {r.routes.length} routes</p></div>
          <div><p className="text-[12px] uppercase tracking-[0.2em] text-[#d4b67a]">Commuting (aggregated)</p>
            {v.transport.commute || kind === "campus" ? (<>
              <p className="mt-2 font-serif text-5xl text-[#f6f0e1]"><CountUp value={r.commute_kg} format={kg} /></p><p className="text-sm text-[#b9c6b8]">{v.transport.commute ? `${v.transport.commute.headcount.toLocaleString("en-IN")} ${who}, mode shares` : "not set up"}</p></>
            ) : <p className="mt-3 text-sm leading-relaxed text-[#c5d2c3]">Employee commuting is estimated per facility and already included in the facility totals. <Link to="/org/compare" className="text-[#e6cf9c] underline">See facilities</Link></p>}</div>
          <div className="rounded-2xl bg-black/15 p-4 ring-1 ring-white/10">
            {[1, 2, 3].map((s) => <p key={s} className="flex justify-between text-sm text-[#c5d2c3]"><span>Scope {s}</span><span className="tabular-nums text-[#f6f0e1]">{kg(r.by_scope[String(s)] ?? 0)}</span></p>)}
            <p className="mt-2 text-[11px] text-[#a9bba9]">{r.month_label} · one operating month</p>
          </div>
        </div>
      </section>

      {editing && <Editor view={v} kind={kind} onSaved={(nv) => { setV(nv); setEditing(false); setChanges({}); }} />}

      <h2 className="mt-10 font-serif text-2xl">Routes</h2>
      <p className="mt-1 text-sm text-muted">Move a control to try a scenario. Only the routes you change are recomputed; the fuel log is replaced by that route's own measured economy.</p>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {r.routes.map((x) => {
          const b = v.transport.routes.find((k) => k.id === x.id)!;
          const c = changes[x.id] ?? { route_id: x.id };
          const s = scen[x.id];
          return (
            <article key={x.id} className="surface rounded-[28px] p-5">
              <div className="flex items-start justify-between gap-3">
                <div><p className="font-medium">{x.name}</p><p className="text-xs text-muted">{x.vehicle_label} · {b.ownership} · {x.schedule}</p></div>
                <div className="text-right"><p className="font-serif text-2xl tabular-nums">{kg(x.kg)}</p><p className="text-[11px] text-muted">per month</p></div>
              </div>
              <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-panel-2/60 p-2"><dt className="text-[10.5px] uppercase tracking-wider text-muted">Per bus</dt><dd className="tabular-nums">{x.per_bus_kg != null ? kg(x.per_bus_kg) : "–"}</dd></div>
                <div className="rounded-xl bg-panel-2/60 p-2"><dt className="text-[10.5px] uppercase tracking-wider text-muted">Per ride</dt><dd className="tabular-nums">{x.per_passenger_trip_kg != null ? `${num(x.per_passenger_trip_kg * 1000, 0)} g` : "–"}</dd></div>
                <div className="rounded-xl bg-panel-2/60 p-2"><dt className="text-[10.5px] uppercase tracking-wider text-muted">Per pass.-km</dt><dd className="tabular-nums">{x.per_passenger_km_kg != null ? `${num(x.per_passenger_km_kg * 1000, 0)} g` : "–"}</dd></div>
              </dl>
              {x.occupancy_pct != null && (
                <div className="mt-3"><div className="flex justify-between text-xs text-muted"><span>Occupancy</span><span>{pct(x.occupancy_pct)} of seats</span></div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel-2"><div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(1, x.occupancy_pct) * 100}%` }} /></div></div>
              )}
              <p className="mt-3 font-mono text-[11px] leading-relaxed text-muted break-words">{x.energy_basis}{x.line ? ` → ${num(x.energy)} ${x.energy_unit} × ${x.line.factor.value} ${x.line.factor.unit}` : ""}</p>
              {x.notes.map((n) => <p key={n} className="mt-1 text-xs text-warn">{n}</p>)}

              <details className="mt-4 rounded-2xl bg-panel-2/50 p-3">
                <summary className="cursor-pointer text-sm text-accent">Try a scenario</summary>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="block"><span className={label}>Buses</span><input type="number" min={0} className={field} value={c.buses ?? b.buses} onChange={(e) => ch(x.id, { buses: Number(e.target.value) })} /></label>
                  <label className="block"><span className={label}>Trips / day</span><input type="number" min={0} step={0.5} className={field} value={c.trips_per_day ?? b.trips_per_day} onChange={(e) => ch(x.id, { trips_per_day: Number(e.target.value) })} /></label>
                  <label className="block"><span className={label}>Riders / trip</span><input type="number" min={0} className={field} value={c.riders_per_trip ?? b.riders_per_trip} onChange={(e) => ch(x.id, { riders_per_trip: Number(e.target.value) })} /></label>
                  <label className="block"><span className={label}>Vehicle</span>
                    <select className={field} value={c.vehicle_type ?? b.vehicle_type} onChange={(e) => ch(x.id, { vehicle_type: e.target.value as Change["vehicle_type"] })}>
                      <option value="diesel">Diesel</option><option value="cng">CNG</option><option value="electric">Electric</option></select></label>
                  {(c.vehicle_type ?? b.vehicle_type) !== b.vehicle_type && (
                    (c.vehicle_type === "electric")
                      ? <label className="col-span-2 block"><span className={label}>kWh per km (your figure)</span><input type="number" min={0} step={0.05} className={field} value={c.kwh_per_km ?? ""} onChange={(e) => ch(x.id, { kwh_per_km: Number(e.target.value) || undefined })} /></label>
                      : <label className="col-span-2 block"><span className={label}>Km per {c.vehicle_type === "cng" ? "kg" : "L"} (your figure)</span><input type="number" min={0} step={0.1} className={field} value={c.km_per_unit ?? ""} onChange={(e) => ch(x.id, { km_per_unit: Number(e.target.value) || undefined })} /></label>
                  )}
                </div>
                {s && <p className="mt-3 text-sm">Scenario: <span className="font-medium tabular-nums">{kg(s.kg)}</span> a month ({x.kg ? `${s.kg <= x.kg ? "−" : "+"}${pct(Math.abs(x.kg - s.kg) / x.kg)}` : "–"}){s.per_passenger_trip_kg != null && `, ${num(s.per_passenger_trip_kg * 1000, 0)} g per ride`}{s.notes.length ? ` · ${s.notes[0]}` : ""}</p>}
                {changes[x.id] && <button onClick={() => { const n = { ...changes }; delete n[x.id]; setChanges(n); }} className="mt-2 text-xs text-muted underline">Reset this route</button>}
              </details>
            </article>
          );
        })}
      </div>
      {cmp && (
        <div role="status" className="sticky bottom-4 z-10 mx-auto mt-5 flex max-w-xl items-center justify-between gap-4 rounded-full bg-cta px-5 py-3 text-sm text-cta-ink shadow-[var(--shadow-lift)]">
          <span>Scenario total {kg(cmp.scenario.total_kg)} / month</span>
          <span className="font-semibold">{cmp.saved_kg >= 0 ? "saves" : "adds"} {kg(Math.abs(cmp.saved_kg))} ({pct(Math.abs(cmp.saved_pct))})</span>
        </div>
      )}

      {v.transport.commute && (
        <section className="surface mt-8 rounded-[28px] p-5 sm:p-6">
          <Kicker>Commuting · {v.transport.commute.provenance}</Kicker>
          <h2 className="mt-1 font-serif text-2xl">How {who} get here</h2>
          <p className="mt-1 text-sm text-muted">{v.transport.commute.note} Only aggregated shares are stored, never anyone's journeys.</p>
          <ul className="mt-5 space-y-3">
            {r.commute_lines.map((l) => (
              <li key={l.activity_id}>
                <div className="flex justify-between text-sm"><span>{l.label}</span><span className="tabular-nums">{kg(l.kg)}</span></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-panel-2"><div className="h-full rounded-full bg-[var(--ramp-2)]" style={{ width: `${(l.kg / Math.max(...r.commute_lines.map((k) => k.kg))) * 100}%` }} /></div>
                <p className="mt-1 font-mono text-[11px] text-muted break-words">{l.formula}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
