import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, PageHeader } from "../components/ui";

interface ScanResult {
  status: "ready" | "needs_user" | "failed"; error?: string; provider?: string;
  fields?: { period_start: string | null; period_end: string | null; kwh: number | null; amount_inr: number | null };
  confidence?: Record<string, number>; issues?: string[]; questions?: string[];
}
type Fields = { period_start: string; period_end: string; kwh: string; amount_inr: string };

const toB64 = (f: File) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(",")[1] ?? "");
  r.onerror = () => rej(new Error("Could not read the file"));
  r.readAsDataURL(f);
});

export default function BillScan() {
  const [status, setStatus] = useState<{ enabled: boolean; vision_chain: { name: string; configured: boolean }[] } | null>(null);
  const [res, setRes] = useState<ScanResult | null>(null);
  const [f, setF] = useState<Fields | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { fetch("/api/ai/status").then((r) => r.json()).then(setStatus).catch(() => undefined); }, []);

  const run = (body: object) => {
    setBusy(true); setSaved(null); setErr(null);
    fetch("/api/ai/bill/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json()).then((x: ScanResult) => {
        setRes(x);
        if (x.fields) setF({ period_start: x.fields.period_start ?? "", period_end: x.fields.period_end ?? "",
          kwh: x.fields.kwh?.toString() ?? "", amount_inr: x.fields.amount_inr?.toString() ?? "" });
      }).catch((e: Error) => setErr(e.message)).finally(() => setBusy(false));
  };
  const onFile = async (file?: File) => { if (file) run({ image_base64: await toB64(file), mime_type: file.type }); };
  const confirm = () => {
    if (!f) return;
    fetch("/api/ai/bill/confirm", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...f, kwh: Number(f.kwh), amount_inr: f.amount_inr ? Number(f.amount_inr) : null }) })
      .then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(JSON.stringify(b.detail)); return b; })
      .then((b) => setSaved(`Saved ${b.kwh} kWh as a measured reading for ${b.saved_period}.`))
      .catch((e: Error) => setErr(e.message));
  };
  const visionReady = status?.enabled && status.vision_chain.some((p) => p.configured);
  const input = "w-full rounded-md border border-line bg-ink px-3 py-2 text-sm";

  return (
    <main className="mx-auto max-w-3xl px-4 pb-24">
      <PageHeader kicker="Optional · AI" title="Scan an electricity bill">
        A photo is read once and thrown away; it is never stored. You always check the numbers before anything is saved.
        Typing the bill in by hand on the <Link to="/" className="text-accent underline">Footprint</Link> page works just as well.
      </PageHeader>
      <Card className="mt-6">
        <p className="text-sm">{visionReady ? "AI reading is on (Gemini Flash first, OpenRouter as backup)." : "AI reading is off on this server (no key or AI_ENABLED not set). The demo bill still works."}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <label className={`rounded-md border px-3 py-2 text-sm ${visionReady ? "cursor-pointer border-accent text-accent" : "cursor-not-allowed border-line text-muted"}`}>
            Upload a photo
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={!visionReady} className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          <button onClick={() => run({ demo: true })} className="rounded-md border border-line px-3 py-2 text-sm hover:border-accent">Try the demo bill</button>
        </div>
        {busy && <p className="mt-3 text-sm text-muted" role="status">Reading…</p>}
      </Card>

      {res?.status === "failed" && <p role="alert" className="mt-6 rounded-md border border-warn/60 p-3 text-sm text-warn">{res.error}</p>}
      {res && res.status !== "failed" && f && (
        <section className="mt-6">
          <p className="text-xs text-muted">Read by: {res.provider}</p>
          {(res.questions?.length ?? 0) > 0 && (
            <ul className="mt-3 space-y-1 rounded-md border border-warn/50 p-3 text-sm">
              {res.questions!.map((q) => <li key={q} className="text-warn">{q}</li>)}
            </ul>
          )}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {(["period_start", "period_end", "kwh", "amount_inr"] as const).map((k) => (
              <label key={k} className="block">
                <span className="mb-1 block text-xs text-muted">{k.replace("_", " ")} · {Math.round((res.confidence?.[k] ?? 0) * 100)}% sure</span>
                <input className={input} type={k.startsWith("period") ? "date" : "number"} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <button onClick={confirm} disabled={!f.kwh || !f.period_end} className="mt-4 rounded-md border border-accent px-3 py-2 text-sm text-accent disabled:opacity-40">
            These are correct: save as a measured reading
          </button>
          {saved && <p role="status" className="mt-3 text-sm text-accent">{saved} <Link to="/" className="underline">See it on Footprint</Link></p>}
        </section>
      )}
      {err && <p role="alert" className="mt-4 text-sm text-warn">{err}</p>}
      <p className="mt-8 text-xs text-muted">Plausibility checks (kWh, billing days, ₹ per kWh) use placeholder ranges, not sourced limits.</p>
    </main>
  );
}
