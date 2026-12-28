import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { imports, instBills, type BillReading, type InstBills } from "../../api";
import { Icon } from "../../components/Icon";
import { Kicker, PageTitle, btnGhost, btnPrimary } from "../../components/kit";
import { monthLabel } from "../../format";
import { field, label } from "../Login";

type Src = "gmail" | "pdf" | "manual";
const SRC: { id: Src; title: string; icon: string; blurb: string; tag: string }[] = [
  { id: "gmail", title: "Gmail auto-sync", icon: "scan", blurb: "Bills in the admin inbox are read for you", tag: "n8n" },
  { id: "pdf", title: "Bill PDF", icon: "file", blurb: "Upload the e-bill you downloaded", tag: "no AI" },
  { id: "manual", title: "Type it in", icon: "inputs", blurb: "Units (kWh) from the bill", tag: "" },
];

/** Electricity bills for a campus or an organisation's facilities: the same ways in as personal mode; admins confirm. */
export default function BillsPage({ kind }: { kind: "campus" | "org" }) {
  const [d, setD] = useState<InstBills | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [src, setSrc] = useState<Src>("pdf");
  const [fac, setFac] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [reading, setReading] = useState<BillReading | null>(null);
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [kwh, setKwh] = useState("");
  const [replaceAsk, setReplaceAsk] = useState(false);
  const [gmail, setGmail] = useState(false);
  const load = useCallback(() => { instBills.list(kind).then((x) => { setD(x); if (!fac && x.facilities.length) setFac(x.facilities.find((f) => !f.linked_campus)?.id ?? x.facilities[0].id); }).catch((e: Error) => setErr(e.message)); }, [kind, fac]);
  useEffect(() => { load(); imports.status().then((s) => setGmail(s.connected)).catch(() => undefined); }, [load]);
  if (err) return <p role="alert" className="p-10 text-center text-warn">Could not load bills: {err}</p>;
  if (!d) return <div className="p-8"><div className="h-72 animate-pulse rounded-[28px] bg-panel-2" /></div>;
  const facName = (id: string) => d.facilities.find((f) => f.id === id)?.name ?? "";
  const who = kind === "campus" ? "campus" : "organization";

  const upload = (f?: File) => {
    if (!f) return;
    setBusy(true); setMsg({}); setReading(null);
    instBills.pdf(kind, f, fac).then((r) => { setReading(r.reading); setMsg({ ok: r.status === "duplicate" ? "This file was already read." : "Read. Check it under \"Waiting for confirmation\" below." }); load(); })
      .catch((e: Error) => setMsg({ err: e.message })).finally(() => setBusy(false));
  };
  const manual = (replace = false) => instBills.manual(kind, { period, kwh: Number(kwh), facility_id: fac, replace })
    .then(() => { setMsg({ ok: `Saved ${kwh} kWh for ${monthLabel(period)}.` }); setKwh(""); setReplaceAsk(false); load(); })
    .catch((e: Error) => { setMsg({ err: e.message }); setReplaceAsk(e.message.includes("Replace")); });

  return (
    <main className="px-4 pb-24 sm:px-8">
      <PageTitle kicker={kind === "campus" ? "Campus" : "Organization"} title="Electricity bills">
        The measured side of the dashboard: every bill here is checked against the prediction and feeds the carbon budget.
        {!d.can_edit && " Administrators add and confirm bills; you can see them."}
      </PageTitle>

      {d.can_edit && (
        <section className="surface mt-6 rounded-[28px] p-5 sm:p-6">
          <Kicker>Add a bill</Kicker>
          {kind === "org" && (
            <div className="mt-3 max-w-sm"><label className={label} htmlFor="b-f">Facility</label>
              <select id="b-f" className={field} value={fac} onChange={(e) => setFac(e.target.value)}>
                {d.facilities.map((f) => <option key={f.id} value={f.id} disabled={f.linked_campus}>{f.name}{f.linked_campus ? " (bills come from its campus)" : ""}</option>)}
              </select></div>
          )}
          <div role="radiogroup" aria-label="How to add it" className="mt-4 grid gap-2.5 sm:grid-cols-3">
            {SRC.map((s) => {
              const on = s.id === src;
              return (
                <button key={s.id} role="radio" aria-checked={on} onClick={() => { setSrc(s.id); setMsg({}); }}
                  className={`group flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all duration-300 ${on ? "border-accent bg-accent-soft shadow-[var(--shadow-soft)]" : "border-line bg-panel hover:-translate-y-0.5 hover:border-accent/50"}`}>
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${on ? "bg-accent text-ink" : "bg-panel-2 text-muted"}`}><Icon name={s.icon} size={17} /></span>
                  <span><span className="block text-sm font-medium">{s.title}</span><span className="block text-[11.5px] text-muted">{s.blurb}</span>
                    {s.id === "gmail" && <span className="mt-1 inline-block rounded-full bg-panel-2 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">{gmail ? "connected" : "set up"}</span>}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-5">
            {src === "pdf" && (
              <div className="rounded-2xl border border-dashed border-line bg-panel-2/40 p-4">
                <label className={`${btnGhost} cursor-pointer`}><Icon name="file" size={16} /> {busy ? "Reading…" : "Upload the electricity bill PDF"}
                  <input type="file" accept="application/pdf" className="sr-only" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
                <p className="mt-2 text-xs text-muted">Read on the server without AI: units, dates and amount, cross-checked against the meter readings. Names and account numbers are never read; the file is not kept.</p>
                {reading && <ul className="mt-2 space-y-0.5 text-xs text-muted">{reading.checks.map((c) => <li key={c.name}>{c.ok === true ? "✓" : c.ok === false ? "✗" : "–"} {c.name}: {c.detail}</li>)}</ul>}
              </div>
            )}
            {src === "gmail" && (
              <div className="rounded-2xl bg-panel-2/50 p-4 text-sm">
                <p className="font-medium">{gmail ? "Your token is connected" : "Not connected yet"}</p>
                <p className="mt-1 text-muted">Use the same n8n workflow as personal mode with your administrator account's token, and add two fields to the request it sends:
                  <code className="mx-1 rounded bg-panel px-1.5 py-0.5 text-xs">"scope": "{who}"</code>
                  {kind === "org" && <code className="rounded bg-panel px-1.5 py-0.5 text-xs">"facility_id": "{fac}"</code>}
                  {kind === "org" && <span> ({facName(fac)})</span>}. Bills then wait below for an administrator to confirm.</p>
                <p className="mt-2 text-xs text-muted">Create the token in <Link to="/settings" className="text-accent underline">Personal → Settings → Email bill import</Link> while signed in as this administrator. Guide: docs/N8N_EMAIL_IMPORT.md.</p>
              </div>
            )}
            {src === "manual" && (
              <div className="grid max-w-xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <div><label className={label} htmlFor="b-p">Bill month</label><input id="b-p" type="month" className={field} value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
                <div><label className={label} htmlFor="b-k">Units (kWh)</label><input id="b-k" type="number" min={0} className={field} value={kwh} onChange={(e) => setKwh(e.target.value)} /></div>
                <button className={btnPrimary} disabled={!kwh} onClick={() => manual(false)}>Save</button>
              </div>
            )}
            {replaceAsk && <button className={`${btnGhost} mt-3`} onClick={() => manual(true)}>Yes, replace that month</button>}
            {msg.ok && <p role="status" className="mt-3 text-sm text-accent">{msg.ok}</p>}
            {msg.err && <p role="alert" className="mt-3 text-sm text-warn">{msg.err}</p>}
          </div>
        </section>
      )}

      {d.pending.length > 0 && (
        <section className="surface mt-5 rounded-[28px] p-5 sm:p-6">
          <Kicker>Waiting for confirmation</Kicker>
          <ul className="mt-4 space-y-3">{d.pending.map((b) => <PendingRow key={b.id} kind={kind} b={b} canEdit={d.can_edit} facName={facName} onDone={(m) => { setMsg({ ok: m }); load(); }} />)}</ul>
        </section>
      )}

      <section className="surface mt-5 rounded-[28px] p-5 sm:p-6">
        <Kicker>Recorded bills</Kicker>
        {d.recorded.length ? (
          <table className="mt-3 w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-normal">Month</th>{kind === "org" && <th className="font-normal">Facility</th>}<th className="text-right font-normal">kWh</th></tr></thead>
            <tbody>{d.recorded.map((r) => (
              <tr key={r.period + r.facility_id} className="border-t border-line">
                <td className="py-2">{monthLabel(r.period)}</td>{kind === "org" && <td>{r.facility}</td>}<td className="text-right tabular-nums">{r.kwh.toLocaleString("en-IN")}</td>
              </tr>))}</tbody>
          </table>
        ) : <p className="mt-2 text-sm text-muted">No bills yet.</p>}
      </section>
    </main>
  );
}

function PendingRow({ kind, b, canEdit, facName, onDone }: { kind: "campus" | "org"; b: InstBills["pending"][number]; canEdit: boolean; facName: (id: string) => string; onDone: (m: string) => void }) {
  const [end, setEnd] = useState(b.period_end);
  const [kwh, setKwh] = useState(String(b.kwh ?? ""));
  const [err, setErr] = useState<{ t: string; replace?: boolean } | null>(null);
  const confirm = (replace = false) => instBills.confirm(kind, b.id, { period_end: end, kwh: Number(kwh), facility_id: b.facility_id, replace })
    .then((r) => onDone(`Saved ${kwh} kWh for ${r.saved_period}.`)).catch((e: Error) => setErr({ t: e.message, replace: e.message.includes("Replace") }));
  return (
    <li className="rounded-2xl border border-line bg-panel p-4">
      <p className="text-sm"><span className="font-medium">{b.provider || "Electricity bill"}</span>
        <span className="text-muted"> · from {b.source_label}{b.facility_id ? ` · ${facName(b.facility_id)}` : ""}{b.period_start ? ` · ${b.period_start} → ${b.period_end}` : ""}</span></p>
      <div className="mt-3 grid max-w-lg grid-cols-2 gap-3">
        <label><span className={label}>Bill period ends</span><input type="date" className={field} value={end} onChange={(e) => setEnd(e.target.value)} disabled={!canEdit} /></label>
        <label><span className={label}>Units (kWh)</span><input type="number" min={0} className={field} value={kwh} onChange={(e) => setKwh(e.target.value)} disabled={!canEdit} /></label>
      </div>
      {b.issues.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-warn">{b.issues.map((i) => <li key={i}>Check: {i}</li>)}</ul>}
      {err && <p role="alert" className="mt-2 text-sm text-warn">{err.t}</p>}
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btnPrimary} disabled={!kwh || !end} onClick={() => confirm(false)}><Icon name="check" size={15} /> These are correct</button>
          {err?.replace && <button className={btnGhost} onClick={() => confirm(true)}>Replace that month</button>}
          <button className={btnGhost} onClick={() => instBills.reject(kind, b.id).then(() => onDone("Import discarded."))}>Discard</button>
        </div>
      )}
    </li>
  );
}
