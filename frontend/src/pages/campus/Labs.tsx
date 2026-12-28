import { useEffect, useMemo, useState } from "react";
import { hub, type LabEquipment, type LabResult, type LabType } from "../../api";
import { Icon } from "../../components/Icon";
import { CountUp, Kicker, PageTitle, Segmented } from "../../components/kit";
import { kg, pct } from "../../format";

const ICON: Record<string, string> = { cs: "chip", electronics: "bolt", mech: "settings", arch: "building", design: "sparkle", chem: "flame" };
type Sess = { items: LabEquipment[]; hours: number; days: number; ac: boolean };

function Stepper({ v, on, label }: { v: number; on: (n: number) => void; label: string }) {
  return (
    <span className="inline-flex items-center rounded-full bg-panel ring-1 ring-line">
      <button aria-label={`Fewer ${label}`} onClick={() => on(Math.max(0, v - 1))} className="px-2.5 py-1 text-muted hover:text-text">−</button>
      <span className="w-7 text-center text-sm tabular-nums">{v}</span>
      <button aria-label={`More ${label}`} onClick={() => on(v + 1)} className="px-2.5 py-1 text-muted hover:text-text">+</button>
    </span>
  );
}

function Bars({ r, other }: { r: LabResult; other: LabResult }) {
  const max = Math.max(...r.rows.map((x) => x.kg), ...other.rows.map((x) => x.kg), 0.001);
  return (
    <ul className="space-y-2.5">
      {r.rows.map((x) => (
        <li key={x.id}>
          <div className="flex justify-between gap-2 text-sm"><span className={x.id === "ac_heat" ? "text-warn" : ""}>{x.label}</span><span className="tabular-nums text-muted">{kg(x.kg)}</span></div>
          <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-panel-2">
            <div className="h-full rounded-full transition-all duration-700" style={{ width: `${(x.kg / max) * 100}%`, background: x.id === "ac_heat" ? "var(--series-base)" : "var(--series-prop)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function Labs() {
  const [d, setD] = useState<Awaited<ReturnType<typeof hub.labs>> | null>(null);
  const [type, setType] = useState("cs");
  const [base, setBase] = useState<Sess | null>(null);
  const [scen, setScen] = useState<Sess | null>(null);
  const [res, setRes] = useState<Awaited<ReturnType<typeof hub.labsCompare>> | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { hub.labs().then(setD).catch((e: Error) => setErr(e.message)); }, []);
  const lt: LabType | undefined = d?.lab_types.find((x) => x.id === type);
  useEffect(() => {
    if (!lt) return;
    const s = { items: lt.equipment.map((e) => ({ ...e })), hours: 6, days: 22, ac: true };
    setBase(s); setScen({ ...s, items: s.items.map((e) => ({ ...e })) });
  }, [lt]);
  const toSession = (s: Sess) => ({ lab_type: type, items: s.items, hours_per_day: s.hours, days: s.days, ac_cooled: s.ac, cop: d?.ac_cop.value ?? 3 });
  const key = useMemo(() => JSON.stringify([base, scen]), [base, scen]);
  useEffect(() => {
    if (!base || !scen) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => hub.labsCompare(toSession(base), toSession(scen), ctrl.signal).then(setRes).catch(() => undefined), 180);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <p role="alert" className="p-10 text-center text-warn">Could not load the labs: {err}</p>;
  if (!d || !base || !scen || !lt) return <div className="p-8"><div className="h-80 animate-pulse rounded-[28px] bg-panel-2" /></div>;

  const setItem = (i: number, patch: Partial<LabEquipment>, which: "base" | "scen" = "scen") => {
    const s = which === "base" ? base : scen;
    const items = s.items.map((e, k) => (k === i ? { ...e, ...patch } : e));
    (which === "base" ? setBase : setScen)({ ...s, items });
  };
  const top = res ? [...res.baseline.rows].filter((r) => r.id !== "ac_heat").slice(0, 2).map((r) => r.label.toLowerCase()) : [];

  return (
    <main className="px-4 pb-24 sm:px-8">
      <PageTitle kicker="Campus" title="Labs">Every kind of lab, its equipment, and the air conditioning it quietly adds: each watt a machine uses becomes heat the AC has to pump back out.</PageTitle>

      <div className="no-scrollbar -mx-4 mt-6 flex gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="Lab type">
        {d.lab_types.map((x) => (
          <button key={x.id} role="radio" aria-checked={x.id === type} onClick={() => setType(x.id)}
            className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm transition ${x.id === type ? "bg-cta text-cta-ink shadow-[var(--shadow-soft)]" : "bg-panel text-muted ring-1 ring-line hover:text-text"}`}>
            <Icon name={ICON[x.id] ?? "chip"} size={15} /> {x.label}
          </button>
        ))}
      </div>

      {res && (
        <section className="hero grain relative mt-5 overflow-hidden rounded-[28px] p-6 sm:p-8">
          <div className="relative grid gap-6 sm:grid-cols-3">
            <div><p className="text-[12px] uppercase tracking-[0.2em] text-[#d4b67a]">Now · per month</p>
              <p className="mt-2 font-serif text-5xl text-[#f6f0e1]"><CountUp value={res.baseline.kg} format={kg} /></p>
              <p className="text-sm text-[#b9c6b8]">{Math.round(res.baseline.kwh).toLocaleString("en-IN")} kWh</p></div>
            <div><p className="text-[12px] uppercase tracking-[0.2em] text-[#d4b67a]">With your changes</p>
              <p className="mt-2 font-serif text-5xl text-[#f6f0e1]"><CountUp value={res.scenario.kg} format={kg} /></p>
              <p className="text-sm text-[#b9c6b8]">{res.saved_kg >= 0 ? "saves" : "adds"} {kg(Math.abs(res.saved_kg))} ({pct(Math.abs(res.saved_pct))})</p></div>
            <div className="rounded-2xl bg-black/15 p-4 ring-1 ring-white/10 text-sm text-[#e9e3d2]">
              <p>In plain words: this {lt.label.toLowerCase()} mostly runs on {top.join(" and ") || "its equipment"}.
                {base.ac && res.baseline.ac_kg > 0 && <> The AC adds <strong>{kg(res.baseline.ac_kg)}</strong> ({pct(res.baseline.ac_kg / res.baseline.kg)}) just to remove their heat.</>}</p>
            </div>
          </div>
        </section>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <section className="surface rounded-[28px] p-5 sm:p-6">
          <Kicker>Simulate</Kicker><h2 className="mt-1 font-serif text-2xl">Change how the lab runs</h2>
          <div className="mt-5 space-y-5">
            <div>
              <div className="flex justify-between text-sm"><label htmlFor="lh">Hours a day</label><span className="tabular-nums">{scen.hours} h <span className="text-muted">(now {base.hours})</span></span></div>
              <input id="lh" type="range" min={0} max={16} step={0.5} value={scen.hours} onChange={(e) => setScen({ ...scen, hours: Number(e.target.value) })} className="mt-2 w-full accent-[var(--color-accent)]" />
            </div>
            <div>
              <div className="flex justify-between text-sm"><label htmlFor="ld">Days a month</label><span className="tabular-nums">{scen.days} <span className="text-muted">(now {base.days})</span></span></div>
              <input id="ld" type="range" min={0} max={31} step={1} value={scen.days} onChange={(e) => setScen({ ...scen, days: Number(e.target.value) })} className="mt-2 w-full accent-[var(--color-accent)]" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm">Air-conditioned</span>
              <Segmented label="Air conditioning" size="sm" value={scen.ac ? "on" : "off"} onChange={(v) => setScen({ ...scen, ac: v === "on" })}
                options={[{ value: "on", label: "AC on" }, { value: "off", label: "AC off / fans" }]} />
            </div>
          </div>
          <table className="mt-6 w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="pb-2 font-normal">Equipment</th><th className="pb-2 font-normal">Watts</th><th className="pb-2 font-normal">How many</th></tr></thead>
            <tbody>{scen.items.map((e, i) => (
              <tr key={e.id} className="border-t border-line">
                <td className="py-2 pr-2">{e.label}{e.measured ? <span className="ml-1 text-[10px] text-accent">measured</span> : <span className="ml-1 text-[10px] text-warn">assumed</span>}</td>
                <td className="py-2 pr-2"><input aria-label={`Watts for ${e.label}`} type="number" min={0} value={e.watts} className="w-20 rounded-lg border border-line bg-panel px-2 py-1 text-sm"
                  onChange={(ev) => { const w = Number(ev.target.value); setItem(i, { watts: w, measured: true }, "base"); setItem(i, { watts: w, measured: true }); }} /></td>
                <td className="py-2"><Stepper v={e.count} label={e.label} on={(n) => setItem(i, { count: n })} />
                  {e.count !== base.items[i]?.count && <span className="ml-2 text-xs text-muted">now {base.items[i]?.count}</span>}</td>
              </tr>))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted">Typing watts marks that item measured (use a plug meter). Changing "how many" is the what-if. {d.ac_cop.note}</p>
        </section>

        {res && (
          <section className="surface rounded-[28px] p-5 sm:p-6">
            <Kicker>Where it goes</Kicker><h2 className="mt-1 font-serif text-2xl">Per month, with your changes</h2>
            <div className="mt-5"><Bars r={res.scenario} other={res.baseline} /></div>
            <p className="mt-4 text-xs text-muted">CO₂e = kWh × the CEA grid factor. Wattages and duty shares are placeholders until measured.</p>
          </section>
        )}
      </div>
    </main>
  );
}
