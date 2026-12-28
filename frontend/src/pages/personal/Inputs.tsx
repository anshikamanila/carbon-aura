import { useCallback, useEffect, useState } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import { api, daily, hub, imports, me, tools, type BillKind, type BillReading, type HomeSetup } from "../../api";
import { ImportReview } from "../../components/ImportReview";
import { ProvenanceBadge, QualityFlag } from "../../components/Badges";
import { Icon } from "../../components/Icon";
import { MODE_DEFAULT, legsText } from "../../components/RoutesToday";
import { Kicker, PageTitle, btnGhost, btnPrimary, isoDay } from "../../components/kit";
import { kg, monthLabel } from "../../format";
import type { Factor, InputsResponse, Leg, Place, Provenance, Route, RouteBook } from "../../types";
import { field, label } from "../Login";

const SECTIONS = [
  { id: "home", label: "Home routine", icon: "home", hint: "One-tap daily check-ins" },
  { id: "electricity", label: "Electricity", icon: "bolt", hint: "Bills and meter readings" },
  { id: "gas", label: "Cooking gas", icon: "flame", hint: "LPG refills, PNG bills" },
  { id: "travel", label: "Travel routes", icon: "route", hint: "Recurring journeys" },
  { id: "waste", label: "Waste", icon: "leaf", hint: "Estimates or weighed" },
  { id: "records", label: "All records", icon: "book", hint: "Review and correct" },
];
const thisMonth = () => isoDay(new Date()).slice(0, 7);
const PREFIX: Record<string, string> = { two_wheeler: "twowheeler_", car: "car_", cab: "car_", auto: "auto_", bus: "bus_", metro: "metro_" };
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Msg({ m }: { m: { ok?: string; err?: string } }) {
  if (m.ok) return <p role="status" className="text-sm text-accent">{m.ok}</p>;
  if (m.err) return <p role="alert" className="text-sm text-warn">{m.err}</p>;
  return null;
}

function ProvSelect({ value, onChange, id, options }: { value: Provenance; onChange: (p: Provenance) => void; id: string; options?: Provenance[] }) {
  const text: Record<Provenance, string> = { measured: "Measured (bill or meter)", entered: "Entered (my own figure)", assumed: "Estimate" };
  return (
    <select id={id} className={field} value={value} onChange={(e) => onChange(e.target.value as Provenance)}>
      {(options ?? ["measured", "entered", "assumed"]).map((p) => <option key={p} value={p}>{text[p]}</option>)}
    </select>
  );
}

function Panel({ title, kicker, children, aside }: { title: string; kicker: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="surface rise rounded-3xl p-5 sm:p-7">
      <Kicker>{kicker}</Kicker>
      <h2 className="mt-1 font-serif text-2xl">{title}</h2>
      {aside && <div className="mt-1 text-sm text-muted">{aside}</div>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

// ---------- PDF bill reader ----------
function BillPdf({ onRead }: { onRead: () => void }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ reading: BillReading; status: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const pick = (f?: File) => {
    if (!f) return;
    setBusy(true); setErr(null); setRes(null);
    tools.billPdf(f).then((r) => { setRes(r); onRead(); }).catch((e: Error) => setErr(e.message)).finally(() => setBusy(false));
  };
  return (
    <div className="rounded-2xl border border-dashed border-line bg-panel-2/40 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className={`${btnGhost} cursor-pointer`}>
          <Icon name="file" size={16} /> {busy ? "Reading…" : "Upload a PDF bill"}
          <input type="file" accept="application/pdf" className="sr-only" disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <p className="text-xs text-muted">Read on the server without AI: units, dates and amount only, cross-checked against the meter readings. Names and account numbers are never read; the file is not kept.</p>
      </div>
      {err && <p role="alert" className="mt-3 text-sm text-warn">{err}</p>}
      {res && (
        <div role="status" className="mt-3 text-sm">
          <p className="font-medium">{res.status === "duplicate" ? "Already read this file." : `Read ${res.reading.fields.kwh} kWh${res.reading.status === "checked" ? " · meter readings match ✓" : ""}. Check it below, then confirm.`}</p>
          <ul className="mt-1 space-y-0.5 text-xs text-muted">{res.reading.checks.map((c) => <li key={c.name}>{c.ok === true ? "✓" : c.ok === false ? "✗" : "–"} {c.name}: {c.detail}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

// ---------- four ways to bring a bill in ----------
type Src = "gmail" | "pdf" | "portal" | "manual";
const SRC: { id: Src; title: string; icon: string; blurb: string }[] = [
  { id: "gmail", title: "Gmail auto-sync", icon: "scan", blurb: "Bills in your inbox are read for you" },
  { id: "pdf", title: "Bill PDF", icon: "file", blurb: "Upload the e-bill you downloaded" },
  { id: "portal", title: "Official portal", icon: "building", blurb: "Fetch bills from the provider's site" },
  { id: "manual", title: "Type it in", icon: "inputs", blurb: "From the paper bill or meter" },
];

function SourceCards({ value, onChange, status }: { value: Src; onChange: (s: Src) => void; status: Partial<Record<Src, string>> }) {
  return (
    <div role="radiogroup" aria-label="How to add it" className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
      {SRC.map((s) => {
        const on = s.id === value;
        return (
          <button key={s.id} role="radio" aria-checked={on} onClick={() => onChange(s.id)}
            className={`group relative flex flex-col items-start gap-2 rounded-2xl border p-3.5 text-left transition-all duration-300 ${on ? "border-accent bg-accent-soft shadow-[var(--shadow-soft)]" : "border-line bg-panel hover:-translate-y-0.5 hover:border-accent/50"}`}>
            <span className={`grid h-9 w-9 place-items-center rounded-xl transition ${on ? "bg-accent text-ink" : "bg-panel-2 text-muted group-hover:text-accent"}`}><Icon name={s.icon} size={17} /></span>
            <span className="text-sm font-medium leading-tight">{s.title}</span>
            <span className="text-[11.5px] leading-snug text-muted">{s.blurb}</span>
            {status[s.id] && <span className="mt-auto rounded-full bg-panel-2 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">{status[s.id]}</span>}
          </button>
        );
      })}
    </div>
  );
}

function GmailSource({ what }: { what: "electricity" | "gas" }) {
  const [st, setSt] = useState<{ connected: boolean; last_used_at: number | null; pending: number } | null>(null);
  useEffect(() => { imports.status().then(setSt).catch(() => undefined); }, []);
  return (
    <div className="rounded-2xl bg-panel-2/50 p-4 text-sm">
      <p className="font-medium">{st?.connected ? "Connected" : "Not connected yet"}{st?.connected && st.last_used_at ? ` · last bill ${new Date(st.last_used_at * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}</p>
      <p className="mt-1 text-muted">
        {what === "electricity"
          ? "An n8n workflow watches your Gmail for PDFs with \"bill\", \"electricity\" or \"utility\" (e.g. BESCOM) in the subject, reads the units, dates and amount, and sends them here."
          : "The same n8n workflow, copied for gas, watches for LPG refill invoices (Indane, HP Gas, Bharatgas) and PNG bills (GAIL Gas, IGL, MGL) and sends the quantity and date here."}
        {" "}Every bill waits below for you to check, and the footprint is calculated by Carbon Aura's engine, not the AI.
      </p>
      <p className="mt-2 text-xs text-muted">Setup: create a token in <Link to="/settings" className="text-accent underline">Settings</Link>, then follow docs/N8N_EMAIL_IMPORT.md{what === "gas" ? " (gas: post to /api/ingest/gas-bill)" : ""}.</p>
    </div>
  );
}

function PortalSource({ kinds, onImported }: { kinds: BillKind[]; onImported: () => void }) {
  const [kind, setKind] = useState<BillKind>(kinds[0]);
  const [d, setD] = useState<Awaited<ReturnType<typeof hub.portal>> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setD(null); hub.portal(kind).then(setD).catch(() => undefined); }, [kind]);
  const unit = kind === "electricity" ? "kWh" : kind === "lpg" ? "kg" : "SCM";
  return (
    <div className="rounded-2xl bg-panel-2/50 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{d?.provider ?? "Provider portal"}</p>
        {kinds.length > 1 && <div className="flex gap-1">{kinds.map((k) => (
          <button key={k} onClick={() => setKind(k)} className={`rounded-full px-3 py-1 text-xs ${k === kind ? "bg-cta text-cta-ink" : "bg-panel text-muted ring-1 ring-line"}`}>{k === "lpg" ? "LPG" : "PNG"}</button>))}</div>}
      </div>
      <p className="mt-1 rounded-xl bg-warn/10 px-3 py-2 text-xs text-warn">Demo: these bills are simulated. A real portal connection isn't built: Indian utilities offer no public bill API, and Carbon Aura never asks for your portal password. Download the e-bill and use "Bill PDF" instead.</p>
      <ul className="mt-3 divide-y divide-line">{d?.bills.map((b, i) => (
        <li key={b.period_end} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{b.period_start ? `${b.period_start} → ` : "Delivered "}{b.period_end}</span>
          <span className="tabular-nums">{b.quantity} {unit} · ₹{b.amount_inr}</span>
          <button className="text-xs text-accent underline" onClick={() => hub.portalImport(kind, i).then((r) => { setMsg(r.status === "duplicate" ? "Already imported." : "Added below for you to check."); onImported(); })}>Import</button>
        </li>))}</ul>
      {msg && <p role="status" className="mt-2 text-xs text-accent">{msg}</p>}
    </div>
  );
}

function GasPdf({ onRead }: { onRead: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  return (
    <div className="rounded-2xl border border-dashed border-line bg-panel-2/40 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className={`${btnGhost} cursor-pointer`}><Icon name="file" size={16} /> {busy ? "Reading…" : "Upload an LPG invoice or PNG bill"}
          <input type="file" accept="application/pdf" className="sr-only" disabled={busy} onChange={(e) => {
            const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
            setBusy(true); setMsg({});
            hub.gasPdf(f).then((r) => { setMsg({ ok: r.status === "duplicate" ? "Already read this file." : `Read ${r.reading.quantity ?? "?"} ${r.reading.kind === "lpg" ? "kg LPG" : "SCM PNG"}${r.reading.supplier ? ` from ${r.reading.supplier}` : ""}. Check it below.` }); onRead(); })
              .catch((x: Error) => setMsg({ err: x.message })).finally(() => setBusy(false));
          }} /></label>
        <p className="text-xs text-muted">No AI: the quantity, date and amount are read from the PDF's text (OCR for scans). New reader, not yet tested on real gas bills, so check every field.</p>
      </div>
      <div className="mt-2"><Msg m={msg} /></div>
    </div>
  );
}

// ---------- home routine (daily check-ins) ----------
const APPLIANCE_PRESETS = [
  { id: "ac", label: "Air conditioner", watts: 1500, duty: 0.7, usual_hours: 4 }, { id: "fans", label: "Ceiling fan", watts: 75, duty: 1, usual_hours: 8 },
  { id: "fridge", label: "Fridge", watts: 150, duty: 0.4, usual_hours: 24 }, { id: "lights", label: "Lights", watts: 60, duty: 1, usual_hours: 5 },
  { id: "laptop", label: "Laptop + chargers", watts: 60, duty: 1, usual_hours: 6 }, { id: "geyser", label: "Water heater (geyser)", watts: 2000, duty: 1, usual_hours: 0.5 },
  { id: "tv", label: "TV", watts: 100, duty: 1, usual_hours: 2 }, { id: "washer", label: "Washing machine", watts: 500, duty: 1, usual_hours: 0.5 },
  { id: "iron", label: "Iron", watts: 1000, duty: 0.5, usual_hours: 0.25 }, { id: "microwave", label: "Microwave", watts: 1200, duty: 1, usual_hours: 0.2 },
];

function HomeRoutine() {
  const [h, setH] = useState<HomeSetup | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [has, setHas] = useState(false);
  const [m, setM] = useState<{ ok?: string; err?: string }>({});
  useEffect(() => { daily.home().then((x) => { setH(x.home); setHas(x.has_home); setNotes(x.notes); }).catch((e: Error) => setM({ err: e.message })); }, []);
  if (!h) return <div className="h-72 animate-pulse rounded-3xl bg-panel-2" />;
  const num = (v: string) => Math.max(0, Number(v) || 0);
  const save = () => daily.saveHome(h).then(() => { setHas(true); setM({ ok: "Saved. Check in from Home each day with one tap." }); }).catch((e: Error) => setM({ err: e.message }));
  return (
    <Panel kicker="Inputs" title="Home routine" aside="Like your routes: tell us a normal day once, then confirm or correct it with one tap on Home. Bills calibrate it, so it gets more accurate every month.">
      <div className="grid gap-4 sm:grid-cols-3">
        <div><label className={label} htmlFor="h-n">People at home</label><input id="h-n" type="number" min={1} max={30} className={field} value={h.household} onChange={(e) => setH({ ...h, household: Math.max(1, num(e.target.value)) })} /></div>
        <div><label className={label} htmlFor="h-g">Monthly goal (% less)</label><input id="h-g" type="number" min={0} max={80} className={field} value={Math.round(h.goal_pct * 100)} onChange={(e) => setH({ ...h, goal_pct: Math.min(80, num(e.target.value)) / 100 })} /></div>
        <div><label className={label} htmlFor="h-f">Cooking fuel</label>
          <select id="h-f" className={field} value={h.cooking.fuel} onChange={(e) => setH({ ...h, cooking: { ...h.cooking, fuel: e.target.value as "lpg" | "png" } })}>
            <option value="lpg">LPG cylinder</option><option value="png">Piped gas (PNG)</option></select></div>
      </div>
      <h3 className="mt-7 font-medium">Cooking: minutes the stove is on</h3>
      <div className="mt-3 space-y-2">{h.cooking.meals.map((ml, i) => (
        <div key={i} className="grid grid-cols-[1fr_7rem_auto] items-center gap-2">
          <input aria-label="Meal" className={field} value={ml.label} onChange={(e) => { const meals = [...h.cooking.meals]; meals[i] = { ...ml, label: e.target.value, id: ml.id || e.target.value.toLowerCase().replace(/\W+/g, "_") }; setH({ ...h, cooking: { ...h.cooking, meals } }); }} />
          <input aria-label={`${ml.label} minutes`} type="number" min={0} className={field} value={ml.usual_min} onChange={(e) => { const meals = [...h.cooking.meals]; meals[i] = { ...ml, usual_min: num(e.target.value) }; setH({ ...h, cooking: { ...h.cooking, meals } }); }} />
          <button aria-label="Remove meal" onClick={() => setH({ ...h, cooking: { ...h.cooking, meals: h.cooking.meals.filter((_, k) => k !== i) } })} className="text-muted hover:text-warn"><Icon name="trash" size={16} /></button>
        </div>))}
        <button onClick={() => setH({ ...h, cooking: { ...h.cooking, meals: [...h.cooking.meals, { id: `meal_${Date.now()}`, label: "Snack / tea", usual_min: 10 }] } })} className="text-sm text-accent">+ Add a meal</button>
      </div>
      <p className="mt-1 text-xs text-muted">{notes.burner}</p>
      <h3 className="mt-7 font-medium">Appliances: hours on a normal day</h3>
      <div className="mt-3 space-y-2">{h.appliances.map((a, i) => (
        <div key={a.id} className="grid grid-cols-[1fr_5.5rem_5rem_auto] items-center gap-2 text-sm">
          <span>{a.label}</span>
          <label className="flex items-center gap-1"><input aria-label={`${a.label} watts`} type="number" min={0} className={field} value={a.watts} onChange={(e) => { const ap = [...h.appliances]; ap[i] = { ...a, watts: num(e.target.value) }; setH({ ...h, appliances: ap }); }} /><span className="text-xs text-muted">W</span></label>
          <label className="flex items-center gap-1"><input aria-label={`${a.label} hours`} type="number" min={0} max={24} step={0.5} className={field} value={a.usual_hours} onChange={(e) => { const ap = [...h.appliances]; ap[i] = { ...a, usual_hours: Math.min(24, num(e.target.value)) }; setH({ ...h, appliances: ap }); }} /><span className="text-xs text-muted">h</span></label>
          <button aria-label="Remove appliance" onClick={() => setH({ ...h, appliances: h.appliances.filter((_, k) => k !== i) })} className="text-muted hover:text-warn"><Icon name="trash" size={16} /></button>
        </div>))}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">{APPLIANCE_PRESETS.filter((x) => !h.appliances.some((a) => a.id === x.id)).map((x) => (
        <button key={x.id} onClick={() => setH({ ...h, appliances: [...h.appliances, x] })} className="rounded-full bg-panel-2 px-3 py-1 text-xs hover:bg-accent-soft">+ {x.label}</button>))}</div>
      <p className="mt-2 text-xs text-muted">Watts are typical placeholders: the label on the appliance (or a plug meter) is better. Your electricity bill calibrates the total.</p>
      <h3 className="mt-7 font-medium">Waste</h3>
      <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={h.waste.composting} onChange={(e) => setH({ ...h, waste: { composting: e.target.checked } })} /> We compost kitchen scraps</label>
      <p className="mt-1 text-xs text-muted">{notes.waste} Each day you can tap less / usual / more.</p>
      <div className="mt-6 flex items-center gap-3"><button className={btnPrimary} onClick={save}>{has ? "Save routine" : "Start daily check-ins"}</button><Msg m={m} /></div>
    </Panel>
  );
}

// ---------- electricity ----------
function Electricity({ data, reload }: { data: InputsResponse; reload: () => void }) {
  const [period, setPeriod] = useState(thisMonth());
  const [kwh, setKwh] = useState("");
  const [amt, setAmt] = useState("");
  const [prov, setProv] = useState<Provenance>("measured");
  const [m, setM] = useState<{ ok?: string; err?: string; confirm?: boolean }>({});
  const submit = (replace = false) => {
    setM({});
    me.addElectricity({ period, kwh: Number(kwh), provenance: prov, bill_amount_inr: amt ? Number(amt) : null, replace })
      .then(() => { setM({ ok: `Saved ${kwh} kWh for ${monthLabel(period)}.` }); setKwh(""); setAmt(""); reload(); })
      .catch((e: Error) => setM({ err: e.message, confirm: e.message.includes("Replace") }));
  };
  const rows = data.months.filter((x) => x.inputs.electricity).slice(0, 6);
  const [reviewKey, setReviewKey] = useState(0);
  const [src, setSrc] = useState<Src>("gmail");
  const [gmail, setGmail] = useState(false);
  useEffect(() => { imports.status().then((s) => setGmail(s.connected)).catch(() => undefined); }, []);
  return (
    <Panel kicker="Inputs" title="Electricity" aside="Units (kWh) from your bill or meter. The amount in ₹ is kept for context only; it never changes the CO₂ maths.">
      <SourceCards value={src} onChange={setSrc} status={{ gmail: gmail ? "connected" : "set up", pdf: "no AI", portal: "demo" }} />
      <div className="mt-5">
      {src === "gmail" && <GmailSource what="electricity" />}
      {src === "pdf" && <BillPdf onRead={() => setReviewKey((k) => k + 1)} />}
      {src === "portal" && <PortalSource kinds={["electricity"]} onImported={() => setReviewKey((k) => k + 1)} />}
      {src === "manual" && (<>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className={label} htmlFor="e-p">Bill month</label><input id="e-p" type="month" className={field} value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
        <div><label className={label} htmlFor="e-k">Units used (kWh)</label><input id="e-k" type="number" min={0} inputMode="decimal" className={field} value={kwh} onChange={(e) => setKwh(e.target.value)} /></div>
        <div><label className={label} htmlFor="e-a">Bill amount ₹ (optional)</label><input id="e-a" type="number" min={0} className={field} value={amt} onChange={(e) => setAmt(e.target.value)} /></div>
        <div><label className={label} htmlFor="e-s">Where the number comes from</label><ProvSelect id="e-s" value={prov} onChange={setProv} /></div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button className={btnPrimary} disabled={!kwh || Number(kwh) < 0} onClick={() => submit(false)}>Save reading</button>
        {m.confirm && <button className={btnGhost} onClick={() => submit(true)}>Yes, replace it</button>}
        <Link to="/bill" className={btnGhost}><Icon name="scan" size={16} /> Scan a photo (AI)</Link>
      </div>
      <div className="mt-3"><Msg m={m} /></div>
      <p className="mt-2 text-xs text-muted">Photo scan is optional and needs the AI feature switched on by the team; the photo is discarded after reading and you confirm every field.</p>
      </>)}
      </div>
      <ImportReview key={reviewKey} onSaved={reload} kinds={["electricity"]} compact />
      {rows.length > 0 && (
        <table className="mt-6 w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-normal">Month</th><th className="font-normal">kWh</th><th className="font-normal">Source</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.period} className="border-t border-line">
              <td className="py-2">{monthLabel(r.period)}{r.is_sample && <span className="ml-2 text-[10px] text-warn">SAMPLE</span>}</td>
              <td className="tabular-nums">{r.inputs.electricity!.kwh}</td>
              <td><span className="flex flex-wrap items-center gap-1.5"><ProvenanceBadge p={r.inputs.electricity!.provenance} />
                {r.inputs.electricity!.source && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-accent">Imported · {r.inputs.electricity!.source}</span>}</span></td>
              <td className="text-right"><button className="text-xs text-muted hover:text-warn" onClick={() => me.remove({ period: r.period, field: "electricity" }).then(reload)}>Remove</button></td>
            </tr>))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

// ---------- cooking gas ----------
function Gas({ data, reload }: { data: InputsResponse; reload: () => void }) {
  const [day, setDay] = useState(isoDay(new Date()));
  const [lpg, setLpg] = useState("");
  const [lprov, setLprov] = useState<Provenance>("entered");
  const [period, setPeriod] = useState(thisMonth());
  const [scm, setScm] = useState("");
  const [m1, setM1] = useState<{ ok?: string; err?: string }>({});
  const [m2, setM2] = useState<{ ok?: string; err?: string; confirm?: boolean }>({});
  const [reviewKey, setReviewKey] = useState(0);
  const [src, setSrc] = useState<Src>("gmail");
  const [gmail, setGmail] = useState(false);
  useEffect(() => { imports.status().then((s) => setGmail(s.connected)).catch(() => undefined); }, []);
  const refills = data.months.flatMap((r) => r.inputs.fuels.filter((f) => f.factor_id === "fuel_lpg").map((f) => ({ ...f, period: r.period, sample: r.is_sample })));
  const savePng = (replace = false) => me.addPng({ period, scm: Number(scm), provenance: "measured", replace })
    .then(() => { setM2({ ok: `Saved ${scm} SCM for ${monthLabel(period)}.` }); setScm(""); reload(); })
    .catch((e: Error) => setM2({ err: e.message, confirm: e.message.includes("Replace") }));
  return (
    <Panel kicker="Inputs" title="Cooking gas" aside="LPG refills (kg) and piped gas bills (SCM). Both are bought online now, so the same four ways work.">
      <SourceCards value={src} onChange={setSrc} status={{ gmail: gmail ? "connected" : "set up", pdf: "beta", portal: "demo" }} />
      <div className="mt-5">
      {src === "gmail" && <GmailSource what="gas" />}
      {src === "pdf" && <GasPdf onRead={() => setReviewKey((k) => k + 1)} />}
      {src === "portal" && <PortalSource kinds={["lpg", "png"]} onImported={() => setReviewKey((k) => k + 1)} />}
      {src === "manual" && (<>
      <h3 className="font-medium">LPG refill</h3>
      <p className="mt-1 text-sm text-muted">Enter the net kg on the receipt. A refill is counted in the month you bought it; the same date twice is refused.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div><label className={label} htmlFor="l-d">Refill date</label><input id="l-d" type="date" className={field} value={day} onChange={(e) => setDay(e.target.value)} /></div>
        <div><label className={label} htmlFor="l-k">Net LPG (kg)</label><input id="l-k" type="number" min={0} step="0.1" className={field} value={lpg} onChange={(e) => setLpg(e.target.value)} /></div>
        <div><label className={label} htmlFor="l-s">Source</label><ProvSelect id="l-s" value={lprov} onChange={setLprov} options={["measured", "entered"]} /></div>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button className={btnPrimary} disabled={!lpg} onClick={() => me.addLpg({ day, kg: Number(lpg), provenance: lprov })
          .then(() => { setM1({ ok: `Refill of ${lpg} kg saved.` }); setLpg(""); reload(); }).catch((e: Error) => setM1({ err: e.message }))}>Save refill</button>
        <Msg m={m1} />
      </div>
      {refills.length > 0 && (
        <ul className="mt-4 space-y-1 text-sm">{refills.slice(0, 8).map((f) => (
          <li key={f.period + f.id} className="flex items-center justify-between border-t border-line py-2">
            <span>{f.id.startsWith("lpg-refill-") ? `Refill ${f.id.slice(11)}` : `${monthLabel(f.period)} (monthly total)`}{f.sample && <span className="ml-2 text-[10px] text-warn">SAMPLE</span>}</span>
            <span className="flex items-center gap-3"><span className="tabular-nums">{f.quantity} kg</span><ProvenanceBadge p={f.provenance} />
              <button className="text-xs text-muted hover:text-warn" onClick={() => me.remove({ period: f.period, field: "fuel", fuel_id: f.id }).then(reload)}>Remove</button></span>
          </li>))}
        </ul>
      )}
      <div className="hairline my-8" />
      <h3 className="font-medium">PNG (piped gas) bill</h3>
      <p className="mt-1 text-sm text-muted">{data.png_note}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div><label className={label} htmlFor="p-p">Bill month</label><input id="p-p" type="month" className={field} value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
        <div><label className={label} htmlFor="p-s">Gas used (SCM)</label><input id="p-s" type="number" min={0} step="0.1" className={field} value={scm} onChange={(e) => setScm(e.target.value)} /></div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button className={btnPrimary} disabled={!scm} onClick={() => savePng(false)}>Save PNG reading</button>
        {m2.confirm && <button className={btnGhost} onClick={() => savePng(true)}>Yes, replace it</button>}
        <Msg m={m2} />
      </div>
      {data.png.length > 0 && <p className="mt-3 text-sm text-muted">Recorded: {data.png.map((p) => `${monthLabel(p.period)} ${p.scm} SCM`).join(" · ")}</p>}
      </>)}
      </div>
      <ImportReview key={reviewKey} onSaved={reload} kinds={["lpg", "png"]} compact />
    </Panel>
  );
}

// ---------- waste ----------
function Waste({ data, reload }: { data: InputsResponse; reload: () => void }) {
  const [period, setPeriod] = useState(thisMonth());
  const [w, setW] = useState("");
  const [prov, setProv] = useState<Provenance>("assumed");
  const [m, setM] = useState<{ ok?: string; err?: string }>({});
  const rows = data.months.filter((x) => x.inputs.waste).slice(0, 6);
  return (
    <Panel kicker="Inputs" title="Waste" aside="Household waste that goes to the landfill bin. Weigh it for a week if you can (mark it measured); otherwise an estimate is fine and is labelled as one.">
      <div className="grid gap-4 sm:grid-cols-3">
        <div><label className={label} htmlFor="w-p">Month</label><input id="w-p" type="month" className={field} value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
        <div><label className={label} htmlFor="w-k">Waste (kg / month)</label><input id="w-k" type="number" min={0} className={field} value={w} onChange={(e) => setW(e.target.value)} /></div>
        <div><label className={label} htmlFor="w-s">Source</label><ProvSelect id="w-s" value={prov} onChange={setProv} /></div>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button className={btnPrimary} disabled={!w} onClick={() => me.addWaste({ period, kg: Number(w), provenance: prov })
          .then(() => { setM({ ok: `Saved ${w} kg for ${monthLabel(period)}.` }); setW(""); reload(); }).catch((e: Error) => setM({ err: e.message }))}>Save</button>
        <Msg m={m} />
      </div>
      <p className="mt-3 flex items-center gap-2 text-xs text-muted"><QualityFlag q="unverified" /> The landfill factor is a UK figure (no Indian one found), so waste is flagged.</p>
      {rows.length > 0 && <p className="mt-4 text-sm text-muted">{rows.map((r) => `${monthLabel(r.period)} ${r.inputs.waste!.kg} kg (${r.inputs.waste!.provenance === "assumed" ? "estimate" : r.inputs.waste!.provenance})`).join(" · ")}</p>}
    </Panel>
  );
}

// ---------- travel routes ----------
function LegRow({ leg, factors, onChange, onRemove }: { leg: Leg; factors: Factor[]; onChange: (l: Leg) => void; onRemove?: () => void }) {
  const classes = PREFIX[leg.mode] ? factors.filter((f) => f.id.startsWith(PREFIX[leg.mode])) : [];
  return (
    <div className="grid grid-cols-2 gap-2 rounded-2xl bg-panel-2/60 p-3 sm:grid-cols-[1fr_1.6fr_.7fr_.7fr_auto]">
      <select aria-label="Mode" className={field} value={leg.mode} onChange={(e) => onChange({ ...leg, mode: e.target.value, factor_id: MODE_DEFAULT[e.target.value].factor_id })}>
        {Object.entries(MODE_DEFAULT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
      </select>
      {classes.length > 1 ? (
        <select aria-label="Vehicle type" className={field} value={leg.factor_id ?? ""} onChange={(e) => onChange({ ...leg, factor_id: e.target.value })}>
          {classes.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
      ) : <span className="self-center text-xs text-muted">{leg.mode === "walk" || leg.mode === "cycle" ? "No fuel burned: counts as zero" : classes[0]?.label}</span>}
      <label className="block"><span className="sr-only">Distance km</span>
        <input type="number" min={0} step="0.1" className={field} value={leg.km} onChange={(e) => onChange({ ...leg, km: Number(e.target.value) })} aria-label="Distance in km" /></label>
      {["car", "cab", "auto", "two_wheeler"].includes(leg.mode) ? (
        <input type="number" min={1} step="1" className={field} value={leg.occupancy ?? 1} onChange={(e) => onChange({ ...leg, occupancy: Math.max(1, Number(e.target.value)) })} aria-label="People sharing" title="People sharing the vehicle" />
      ) : <span />}
      {onRemove ? <button onClick={onRemove} aria-label="Remove leg" className="self-center text-muted hover:text-warn"><Icon name="trash" size={16} /></button> : <span />}
    </div>
  );
}

const findPlace = (places: Place[], text: string) => places.find((p) => p.label.trim().toLowerCase() === text.trim().toLowerCase() && p.address);

function RouteDistance({ from, to, places, onUse }: { from: string; to: string; places: Place[]; onUse: (km: number) => void }) {
  const [r, setR] = useState<{ km: number; note: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const a = findPlace(places, from), b = findPlace(places, to);
  const unset = [from, to].filter((v) => places.some((p) => p.label.trim().toLowerCase() === v.trim().toLowerCase() && !p.address));
  const find = () => {
    setBusy(true); setErr(null); setR(null);
    tools.routeDistance(a?.address ?? from, b?.address ?? to, {
      ...(a?.lat != null && a?.lon != null ? { origin_lat: a.lat, origin_lon: a.lon } : {}),
      ...(b?.lat != null && b?.lon != null ? { destination_lat: b.lat, destination_lon: b.lon } : {}),
    }).then((x) => setR({ km: x.distance_km, note: [x.matched_origin, x.matched_destination].filter(Boolean).join(" → ") }))
      .catch((e: Error) => setErr(e.message)).finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-panel-2/60 px-3 py-2.5 text-sm">
      <button type="button" className={btnGhost} disabled={busy || from.trim().length < 2 || to.trim().length < 2} onClick={find}>
        <Icon name="route" size={15} /> {busy ? "Looking up…" : "Find road distance"}</button>
      {r ? <span className="flex flex-wrap items-center gap-2"><span><strong className="tabular-nums">{r.km} km</strong> by road</span>
          <button type="button" className="text-accent underline" onClick={() => onUse(r.km)}>Use for the main leg</button>
          {r.note && <span className="w-full text-xs text-muted">Matched: {r.note}</span>}</span>
        : err ? <span className="text-warn">{err}</span>
          : unset.length ? <span className="text-xs text-warn">Set the address for {unset.join(" and ")} under "My places" above first.</span>
            : <span className="text-xs text-muted">Uses OpenStreetMap with {a || b ? "your saved addresses" : "the two places you typed"} (driving distance; you still pick the mode).</span>}
    </div>
  );
}

function RouteForm({ r, factors, places, onSave, onCancel }: { r: Route; factors: Factor[]; places: Place[]; onSave: (r: Route) => void; onCancel: () => void }) {
  const [x, setX] = useState<Route>(r);
  const [exc, setExc] = useState("");
  const setLeg = (which: "outbound" | "return_legs", i: number, l: Leg) => {
    const arr = [...(x[which] ?? [])]; arr[i] = l; setX({ ...x, [which]: arr });
  };
  return (
    <div className="rise space-y-4 rounded-3xl border border-accent/40 bg-panel p-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <div><label className={label} htmlFor="r-n">Route name</label><input id="r-n" className={field} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></div>
        <datalist id="my-places">{places.map((p) => <option key={p.label} value={p.label}>{p.address}</option>)}</datalist>
        <div><label className={label} htmlFor="r-o">From</label><input id="r-o" list="my-places" className={field} value={x.origin ?? ""} onChange={(e) => setX({ ...x, origin: e.target.value, name: x.name || `${e.target.value} → ${x.destination ?? ""}` })} /></div>
        <div><label className={label} htmlFor="r-d">To</label><input id="r-d" list="my-places" className={field} value={x.destination ?? ""} onChange={(e) => setX({ ...x, destination: e.target.value })} /></div>
      </div>
      <RouteDistance from={x.origin ?? ""} to={x.destination ?? ""} places={places} onUse={(km) => {
        const i = Math.max(0, x.outbound.findIndex((l) => l.mode !== "walk" && l.mode !== "cycle"));
        setLeg("outbound", i, { ...x.outbound[i], km });
      }} />
      <div>
        <p className={label}>Outbound legs (mode · vehicle · km · people sharing)</p>
        <div className="space-y-2">
          {x.outbound.map((l, i) => <LegRow key={i} leg={l} factors={factors} onChange={(nl) => setLeg("outbound", i, nl)}
            onRemove={x.outbound.length > 1 ? () => setX({ ...x, outbound: x.outbound.filter((_, k) => k !== i) }) : undefined} />)}
        </div>
        <button onClick={() => setX({ ...x, outbound: [...x.outbound, { mode: "walk", factor_id: null, km: 0.5 }] })} className="mt-2 text-sm text-accent">+ Add a leg (e.g. walk to the metro)</button>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={x.return_legs != null} onChange={(e) => setX({ ...x, return_legs: e.target.checked ? [...x.outbound].reverse() : null })} />
        The way back is different
      </label>
      {x.return_legs && (
        <div className="space-y-2">{x.return_legs.map((l, i) => <LegRow key={i} leg={l} factors={factors} onChange={(nl) => setLeg("return_legs", i, nl)}
          onRemove={x.return_legs!.length > 1 ? () => setX({ ...x, return_legs: x.return_legs!.filter((_, k) => k !== i) }) : undefined} />)}
          <button onClick={() => setX({ ...x, return_legs: [...x.return_legs!, { mode: "walk", factor_id: null, km: 0.5 }] })} className="text-sm text-accent">+ Add a leg</button></div>
      )}
      <div>
        <p className={label}>Days</p>
        <div className="flex flex-wrap gap-1.5">{WEEK.map((w, i) => {
          const on = x.weekdays.includes(i);
          return <button key={w} aria-pressed={on} onClick={() => setX({ ...x, weekdays: on ? x.weekdays.filter((k) => k !== i) : [...x.weekdays, i].sort() })}
            className={`h-9 w-11 rounded-full text-sm transition ${on ? "bg-cta text-cta-ink" : "bg-panel-2 text-muted hover:text-text"}`}>{w}</button>;
        })}</div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={label} htmlFor="r-f">How often</label>
          <select id="r-f" className={field} value={x.frequency ?? "weekly"} onChange={(e) => setX({ ...x, frequency: e.target.value as Route["frequency"] })}>
            <option value="weekly">Every week</option><option value="alternate_weeks">Every other week</option></select></div>
        <div><label className={label} htmlFor="r-e">Cancelled classes / exceptions</label>
          <div className="flex gap-2"><input id="r-e" type="date" className={field} value={exc} onChange={(e) => setExc(e.target.value)} />
            <button className={btnGhost} disabled={!exc} onClick={() => { setX({ ...x, exceptions: [...new Set([...x.exceptions, exc])].sort() }); setExc(""); }}>Add</button></div>
          {x.exceptions.length > 0 && <p className="mt-1.5 flex flex-wrap gap-1.5 text-xs">{x.exceptions.map((d) => (
            <button key={d} onClick={() => setX({ ...x, exceptions: x.exceptions.filter((k) => k !== d) })} className="rounded-full bg-panel-2 px-2 py-0.5 hover:text-warn">{d} ✕</button>))}</p>}
        </div>
      </div>
      <div className="flex gap-3">
        <button className={btnPrimary} disabled={!x.name || !x.weekdays.length} onClick={() => onSave(x)}>Save route</button>
        <button className={btnGhost} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

const DEFAULT_PLACES: Place[] = [{ label: "Home", address: "" }, { label: "College", address: "" }, { label: "Hostel", address: "" }];

/** Saved addresses (Home, College, Hostel…): searched on OpenStreetMap, so routes measure real addresses, not a word. */
function MyPlaces({ places, onSave }: { places: Place[]; onSave: (p: Place[]) => void }) {
  const [list, setList] = useState<Place[]>(places);
  const [q, setQ] = useState<Record<number, string>>({});
  const [hits, setHits] = useState<{ i: number; results: { address: string; lat: number; lon: number }[] } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (i: number, p: Partial<Place>) => setList(list.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const search = (i: number) => {
    const text = (q[i] ?? list[i].address).trim();
    if (text.length < 3) { setErr("Type at least 3 characters of the address."); return; }
    setBusy(i); setErr(null); setHits(null);
    tools.placeSearch(text).then((r) => r.results.length ? setHits({ i, results: r.results }) : setErr("No match. Add the area and city, e.g. \"Koramangala, Bengaluru\"."))
      .catch((e: Error) => setErr(e.message)).finally(() => setBusy(null));
  };
  return (
    <div className="rounded-2xl bg-panel-2/50 p-4">
      <p className="font-medium">My places</p>
      <p className="mt-0.5 text-xs text-muted">Set the real address once; routes then measure from it. Search uses OpenStreetMap with only the text you type.</p>
      <div className="mt-3 space-y-2.5">
        {list.map((p, i) => (
          <div key={i}>
            <div className="grid grid-cols-[7rem_1fr_auto_auto] items-center gap-2">
              <input aria-label="Place name" className={field} value={p.label} onChange={(e) => set(i, { label: e.target.value })} />
              <input aria-label={`${p.label} address`} className={field} placeholder="Search an address, e.g. Koramangala, Bengaluru"
                value={q[i] ?? p.address} onChange={(e) => { setQ({ ...q, [i]: e.target.value }); set(i, { address: e.target.value, lat: null, lon: null }); }}
                onKeyDown={(e) => e.key === "Enter" && search(i)} />
              <button type="button" className={btnGhost} disabled={busy === i} onClick={() => search(i)}><Icon name="search" size={15} /> {busy === i ? "…" : "Find"}</button>
              <button type="button" aria-label={`Remove ${p.label}`} className="text-muted hover:text-warn" onClick={() => setList(list.filter((_, k) => k !== i))}><Icon name="trash" size={16} /></button>
            </div>
            {p.lat != null && <p className="ml-[7.5rem] mt-1 text-[11px] text-accent">✓ located on the map</p>}
            {hits?.i === i && (
              <ul className="ml-[7.5rem] mt-1.5 overflow-hidden rounded-xl border border-line bg-panel text-sm">
                {hits.results.map((h) => (
                  <li key={`${h.lat},${h.lon}`}><button type="button" className="w-full px-3 py-2 text-left hover:bg-accent-soft"
                    onClick={() => { set(i, { address: h.address, lat: h.lat, lon: h.lon }); setQ({ ...q, [i]: h.address }); setHits(null); }}>{h.address}</button></li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {err && <p role="alert" className="mt-2 text-xs text-warn">{err}</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" className="text-sm text-accent" onClick={() => setList([...list, { label: "Office", address: "" }])}>+ Add a place</button>
        <button type="button" className={btnPrimary} onClick={() => onSave(list.filter((p) => p.label.trim()))}>Save places</button>
      </div>
    </div>
  );
}

function Travel() {
  const [book, setBook] = useState<RouteBook | null>(null);
  const [factors, setFactors] = useState<Factor[]>([]);
  const [editing, setEditing] = useState<Route | null>(null);
  const [hol, setHol] = useState("");
  const [m, setM] = useState<{ ok?: string; err?: string }>({});
  useEffect(() => { me.routes().then(setBook).catch((e: Error) => setM({ err: e.message })); api.factors().then((x) => setFactors(x.factors)); }, []);
  const save = (b: RouteBook, note: string) => me.saveRoutes(b).then(() => { setBook(b); setEditing(null); setM({ ok: note }); }).catch((e: Error) => setM({ err: e.message }));
  if (!book) return <div className="h-64 animate-pulse rounded-3xl bg-panel-2" />;
  const places = book.places?.length ? book.places : DEFAULT_PLACES;
  return (
    <Panel kicker="Inputs" title="Common routes" aside="Your recurring journeys, like Home → University. Each scheduled day appears on Home as an expected journey you can confirm, correct in one tap, or mark not taken. No GPS: location tracking could be an optional integration later, never a requirement.">
      <div className="mb-5"><MyPlaces places={places} onSave={(p) => save({ ...book, places: p }, "Places saved.")} /></div>
      <div className="space-y-3">
        {book.routes.map((r) => editing?.id === r.id ? (
          <RouteForm key={r.id} r={editing} factors={factors} places={places} onCancel={() => setEditing(null)}
            onSave={(nr) => save({ ...book, routes: book.routes.map((k) => (k.id === nr.id ? nr : k)) }, `Saved ${nr.name}.`)} />
        ) : (
          <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line p-4">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name="route" size={17} /></span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{r.name}</p>
              <p className="text-xs text-muted">{legsText(r.outbound)} · {r.weekdays.map((d) => WEEK[d]).join(", ")}{r.frequency === "alternate_weeks" ? " · every other week" : ""}{r.exceptions.length ? ` · ${r.exceptions.length} exception(s)` : ""}</p>
            </div>
            <button className="text-sm text-accent" onClick={() => setEditing(r)}>Edit</button>
            <button className="text-sm text-muted hover:text-warn" onClick={() => save({ ...book, routes: book.routes.filter((k) => k.id !== r.id) }, `Removed ${r.name}.`)}>Remove</button>
          </div>
        ))}
        {editing && !book.routes.some((r) => r.id === editing.id) && (
          <RouteForm r={editing} factors={factors} places={places} onCancel={() => setEditing(null)} onSave={(nr) => save({ ...book, routes: [...book.routes, nr] }, `Added ${nr.name}.`)} />
        )}
        {!editing && (
          <button className={btnPrimary} onClick={() => setEditing({ id: `route_${Date.now()}`, name: "", origin: "Home", destination: "", weekdays: [0, 1, 2, 3, 4], exceptions: [], frequency: "weekly",
            outbound: [{ mode: "bus", factor_id: "bus_intracity", km: 5 }], return_legs: null })}><Icon name="plus" size={16} /> Add a route</button>
        )}
      </div>
      <div className="hairline my-7" />
      <h3 className="font-medium">Holidays</h3>
      <p className="mt-1 text-sm text-muted">No route runs on these days.</p>
      <div className="mt-3 flex max-w-sm gap-2">
        <input type="date" aria-label="Holiday date" className={field} value={hol} onChange={(e) => setHol(e.target.value)} />
        <button className={btnGhost} disabled={!hol} onClick={() => { save({ ...book, holidays: [...new Set([...book.holidays, hol])].sort() }, "Holiday added."); setHol(""); }}>Add</button>
      </div>
      {book.holidays.length > 0 && <p className="mt-2 flex flex-wrap gap-1.5 text-xs">{book.holidays.map((d) => (
        <button key={d} onClick={() => save({ ...book, holidays: book.holidays.filter((k) => k !== d) }, "Holiday removed.")} className="rounded-full bg-panel-2 px-2 py-0.5 hover:text-warn">{d} ✕</button>))}</p>}
      <div className="mt-4"><Msg m={m} /></div>
    </Panel>
  );
}

// ---------- all records ----------
function Records({ data }: { data: InputsResponse }) {
  if (!data.months.length) return <Panel kicker="Inputs" title="All records"><p className="text-sm text-muted">Nothing recorded yet.</p></Panel>;
  return (
    <Panel kicker="Inputs" title="All records" aside="Every month you have recorded, with each line's formula and source. Measured, entered and estimated values are labelled.">
      <div className="space-y-4">
        {data.months.map((mo) => (
          <details key={mo.period} className="group rounded-2xl border border-line p-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
              <span className="font-medium">{monthLabel(mo.period)}{mo.is_sample && <span className="ml-2 text-[10px] text-warn">SAMPLE</span>}</span>
              <span className="tabular-nums text-sm text-muted">{kg(mo.total_kg)} <Icon name="chevron" size={14} className="inline transition group-open:rotate-90" /></span>
            </summary>
            <ul className="mt-3 space-y-2 text-sm">{mo.lines.map((l) => (
              <li key={l.id} className="border-t border-line pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-2">{l.id.replace(/_/g, " ")} <ProvenanceBadge p={l.provenance} /> <QualityFlag q={l.quality} /></span><span className="tabular-nums">{kg(l.kg)}</span></div>
                <p className="mt-1 font-mono text-xs text-muted break-words">{l.formula}</p>
                <a href={l.url} target="_blank" rel="noreferrer" className="text-xs text-accent underline">{l.source}</a>
              </li>))}
            </ul>
          </details>
        ))}
      </div>
    </Panel>
  );
}

export default function Inputs() {
  const { section = "electricity" } = useParams();
  const [data, setData] = useState<InputsResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(() => { me.inputs().then(setData).catch((e: Error) => setErr(e.message)); }, []);
  useEffect(reload, [reload]);
  return (
    <main className="px-4 pb-24 sm:px-8">
      <PageTitle kicker="Personal" title="Inputs">Add what you have. Anything you skip is estimated and labelled as such; every record can be corrected or removed.</PageTitle>
      <div className="mt-8 grid gap-6 lg:grid-cols-[230px_1fr]">
        <nav aria-label="Input sections" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:sticky lg:top-24 lg:mx-0 lg:flex-col lg:self-start lg:px-0">
          {SECTIONS.map((s) => (
            <NavLink key={s.id} to={`/inputs/${s.id}`} className={({ isActive }) => `flex shrink-0 items-center gap-3 rounded-2xl px-3.5 py-3 transition ${
              isActive || (section === s.id) ? "bg-panel shadow-[var(--shadow-soft)] ring-1 ring-line" : "text-muted hover:bg-panel/60 hover:text-text"}`}>
              <span className={`grid h-8 w-8 place-items-center rounded-xl ${section === s.id ? "bg-accent text-ink" : "bg-panel-2"}`}><Icon name={s.icon} size={16} /></span>
              <span><span className="block text-sm font-medium">{s.label}</span><span className="hidden text-xs text-muted lg:block">{s.hint}</span></span>
            </NavLink>
          ))}
        </nav>
        <div>
          {err && <p role="alert" className="text-warn">Could not load your inputs: {err}</p>}
          {!data && !err && <div className="h-72 animate-pulse rounded-3xl bg-panel-2" />}
          {section === "home" && <HomeRoutine />}
          {data && section === "electricity" && <Electricity data={data} reload={reload} />}
          {data && section === "gas" && <Gas data={data} reload={reload} />}
          {section === "travel" && <Travel />}
          {data && section === "waste" && <Waste data={data} reload={reload} />}
          {data && section === "records" && <Records data={data} />}
        </div>
      </div>
    </main>
  );
}
