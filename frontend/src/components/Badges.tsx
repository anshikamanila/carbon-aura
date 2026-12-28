import type { Provenance, Quality } from "../types";

const PROV_TEXT: Record<Provenance, string> = {
  measured: "From a meter or bill",
  entered: "Typed in by you",
  assumed: "A default we assumed",
};

export function ProvenanceBadge({ p }: { p: Provenance }) {
  return (
    <span
      title={PROV_TEXT[p]}
      className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted"
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full prov-dot-${p}`} />
      {p}
    </span>
  );
}

export function QualityFlag({ q }: { q: Quality }) {
  if (q !== "unverified") return null;
  return (
    <span
      title="This emission factor is not from an official Indian source yet. It is counted, but flagged."
      className="inline-flex items-center gap-1 rounded-full border border-warn/60 px-2 py-0.5 text-[11px] uppercase tracking-wide text-warn"
    >
      <span aria-hidden>!</span> unverified
    </span>
  );
}

export function SampleBanner({ edited, what = "student profile" }: { edited: boolean; what?: string }) {
  return (
    <div role="note" className="border-b border-warn/40 bg-warn/10 px-4 py-2 text-center text-xs tracking-wide text-warn">
      SAMPLE DATA{edited ? " (edited, not saved yet)" : ""}: a made-up {what} for demonstration, not real data.
    </div>
  );
}
