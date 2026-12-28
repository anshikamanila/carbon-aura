import { useEffect, useState } from "react";
import type { PersonalInputs, Prices } from "../types";

interface Citation { n: number; id: string; source: string; url: string; page: number | null; text: string }
interface Explanation { text: string; citations: Citation[]; source: string; note: string }

const SOURCE_LABEL: Record<string, string> = {
  gemini: "Written by Gemini from the sources below", groq: "Written by Groq (fallback) from the sources below",
  openrouter: "Written via OpenRouter (last resort) from the sources below", cached: "Saved AI explanation",
  template: "Plain summary (no AI)",
};

/** "Why this action?" with clickable passage citations. The AI only writes prose; numbers come from the engine. */
export function WhyThis({ actionId, inputs, prices }: { actionId: string; inputs: PersonalInputs; prices: Prices }) {
  const [e, setE] = useState<Explanation | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ask = () => {
    setBusy(true);
    fetch("/api/ai/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action_id: actionId, inputs, prices }) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).then(setE)
      .catch((x: Error) => setErr(x.message)).finally(() => setBusy(false));
  };
  if (!e) return (
    <button onClick={ask} disabled={busy} className="rounded border border-line px-2 py-1 text-xs hover:border-accent disabled:opacity-50">
      {busy ? "Looking up sources…" : "Why this action?"}{err && <span className="ml-2 text-warn">{err}</span>}
    </button>
  );
  return (
    <div className="rounded-md border border-line p-3 text-xs">
      <p className="text-[11px] uppercase tracking-wider text-muted">{SOURCE_LABEL[e.source] ?? e.source}</p>
      <p className="mt-1 text-sm leading-relaxed text-text">{e.text}</p>
      <ol className="mt-2 space-y-1">
        {e.citations.map((c) => (
          <li key={c.n}>
            [{c.n}] <a href={c.url} target="_blank" rel="noreferrer" className="text-accent underline">{c.source}{c.page ? `, p.${c.page}` : ""}</a>
            <span className="block text-muted">“{c.text}”</span>
          </li>
        ))}
      </ol>
      {e.note && <p className="mt-2 text-muted">{e.note}</p>}
    </div>
  );
}

interface Check { period: string; kwh: number; method: string; reference: number; score: number; unusual: boolean; explanation: string }

/** Unusual months by simple statistics (not ML). */
export function UnusualMonths({ source }: { source: "campus" | "personal" }) {
  const [d, setD] = useState<{ checks: Check[]; note: string } | null>(null);
  useEffect(() => { fetch(`/api/ai/anomaly?source=${source}`).then((r) => r.json()).then(setD).catch(() => setD(null)); }, [source]);
  if (!d) return null;
  const odd = d.checks.filter((c) => c.unusual);
  return (
    <div className="mt-6 rounded-xl border border-line p-4 text-sm">
      <p className="font-medium">Unusual months (statistics)</p>
      {odd.length === 0 ? <p className="mt-1 text-muted">No month stands out.</p> : (
        <ul className="mt-2 space-y-1">{odd.map((c) => <li key={c.period}><span className="text-warn">! {c.period}</span> {c.explanation}</li>)}</ul>
      )}
      <p className="mt-2 text-xs text-muted">{d.note}</p>
    </div>
  );
}
