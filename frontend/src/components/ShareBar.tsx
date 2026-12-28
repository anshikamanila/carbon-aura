import type { Provenance } from "../types";
import { pct } from "../format";

const ORDER: Provenance[] = ["measured", "entered", "assumed"];

/** Share of this month's CO2e that rests on measured vs entered vs assumed inputs. */
export function ShareBar({ share }: { share: Record<Provenance, number> }) {
  return (
    <div>
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-line" role="img"
        aria-label={ORDER.map((p) => `${p} ${pct(share[p])}`).join(", ")}>
        {ORDER.filter((p) => share[p] > 0).map((p) => (
          <div key={p} className={`prov-bg-${p}`} style={{ width: `${share[p] * 100}%` }} title={`${p}: ${pct(share[p])}`} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {ORDER.map((p) => (
          <span key={p} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={`h-2 w-2 rounded-full prov-dot-${p}`} />
            <span className="capitalize">{p}</span> <span className="text-text">{pct(share[p])}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
