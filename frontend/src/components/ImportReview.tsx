import { useEffect, useState } from "react";
import { imports, type ImportedBill } from "../api";
import { Icon } from "./Icon";
import { btnGhost, btnPrimary } from "./kit";
import { field, label } from "../pages/Login";

type Draft = { period_start: string; period_end: string; qty: string; amount_inr: string };
const KIND = { electricity: { name: "Electricity bill", unit: "Units (kWh)", icon: "bolt" }, lpg: { name: "LPG refill", unit: "LPG (kg)", icon: "flame" },
  png: { name: "PNG bill", unit: "Gas used (SCM)", icon: "flame" } } as const;

function Row({ b, onDone }: { b: ImportedBill; onDone: (msg: string) => void }) {
  const k = KIND[b.kind] ?? KIND.electricity;
  const [d, setD] = useState<Draft>({ period_start: b.period_start, period_end: b.period_end,
    qty: String((b.kind === "electricity" ? b.kwh : b.quantity) ?? ""), amount_inr: b.amount_inr?.toString() ?? "" });
  const [err, setErr] = useState<{ text: string; replace?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const ok = !!d.qty && !!d.period_end && (b.kind === "lpg" || !!d.period_start);
  const confirm = (replace = false) => {
    setBusy(true); setErr(null);
    const q = Number(d.qty);
    imports.confirm(b.id, { period_start: b.kind === "lpg" ? null : d.period_start, period_end: d.period_end,
      kwh: b.kind === "electricity" ? q : null, quantity: b.kind === "electricity" ? null : q,
      amount_inr: d.amount_inr ? Number(d.amount_inr) : null, replace })
      .then((r) => onDone(`Saved ${d.qty} ${b.unit} as a measured reading for ${r.saved_period}.`))
      .catch((e: Error) => setErr({ text: e.message, replace: e.message.includes("Replace") }))
      .finally(() => setBusy(false));
  };
  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => setD({ ...d, [key]: e.target.value });
  return (
    <li className="rounded-2xl border border-line bg-panel p-4">
      <p className="flex items-center gap-2 text-sm"><Icon name={k.icon} size={15} className="text-accent" />
        <span className="font-medium">{b.provider || k.name}</span>
        <span className="text-muted">· {k.name.toLowerCase()} · from {b.source_label}</span></p>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {b.kind !== "lpg" && <label><span className={label}>From</span><input type="date" className={field} value={d.period_start} onChange={set("period_start")} /></label>}
        <label><span className={label}>{b.kind === "lpg" ? "Delivered on" : "To"}</span><input type="date" className={field} value={d.period_end} onChange={set("period_end")} /></label>
        <label><span className={label}>{k.unit}</span><input type="number" min={0} step="0.1" className={field} value={d.qty} onChange={set("qty")} /></label>
        <label><span className={label}>Amount ₹</span><input type="number" min={0} className={field} value={d.amount_inr} onChange={set("amount_inr")} /></label>
      </div>
      {b.issues.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-warn">{b.issues.map((i) => <li key={i}>Check: {i}</li>)}</ul>}
      {err && <p role="alert" className="mt-2 text-sm text-warn">{err.text}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btnPrimary} disabled={busy || !ok} onClick={() => confirm(false)}><Icon name="check" size={15} /> These are correct</button>
        {err?.replace && <button className={btnGhost} disabled={busy} onClick={() => confirm(true)}>Replace it</button>}
        <button className={btnGhost} disabled={busy} onClick={() => imports.reject(b.id).then(() => onDone("Import discarded."))}>Discard</button>
      </div>
    </li>
  );
}

/** Bills from email (n8n), PDFs or the demo portal. They count only after the user confirms the fields. */
export function ImportReview({ onSaved, kinds, compact = false }: { onSaved: () => void; kinds?: string[]; compact?: boolean }) {
  const [list, setList] = useState<ImportedBill[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => imports.pending().then((r) => setList(kinds ? r.imports.filter((b) => kinds.includes(b.kind)) : r.imports)).catch(() => setList([]));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length && !msg) return null;
  return (
    <section className={`${compact ? "mt-5" : "surface rise mt-5 rounded-[28px] p-5 sm:p-6"}`} aria-labelledby="imports-title">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name="scan" size={17} /></span>
        <div>
          <h2 id="imports-title" className="font-serif text-xl">{list.length ? `${list.length} imported bill${list.length > 1 ? "s" : ""} to check` : "Imported bills"}</h2>
          <p className="text-xs text-muted">From your inbox, a PDF or the portal. Check the numbers; they count only after you confirm.</p>
        </div>
      </div>
      {msg && <p role="status" className="mt-3 text-sm text-accent">{msg}</p>}
      <ul className="mt-4 space-y-3">{list.map((b) => <Row key={b.id} b={b} onDone={(m) => { setMsg(m); load(); onSaved(); }} />)}</ul>
    </section>
  );
}
