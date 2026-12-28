import type { Summary } from "../../types";

export interface FacilityTotal {
  id: string; name: string; city: string; type: string; campus_id: string | null;
  kg: number; low: number; high: number; by_scope: Record<string, number>; by_category: Record<string, number>;
}
export interface OrgFootprint {
  period: { start: string; end: string; label: string }; months: number; summary: Summary;
  by_facility: FacilityTotal[]; by_scope: Record<string, number>;
  top_contributors: { facility_id: string; label: string; category: string; scope: number; kg: number }[]; caveat: string;
}
export interface OrgInfo {
  name: string; is_sample: boolean; caveat: string;
  target: { baseline: { start: string; end: string; label: string }; current: { start: string; end: string; label: string }; target_pct: number } | null;
  facilities: { id: string; name: string; city: string; type: string; campus_id: string | null }[];
}

export const ORG_CATEGORY: Record<string, string> = {
  electricity: "Electricity", fuel: "On-site fuel", company_vehicles: "Company vehicles",
  commuting: "Employee commuting", business_travel: "Business ground travel", waste: "Waste",
};
export const SCOPE_SHORT: Record<string, string> = {
  "1": "Scope 1 · fuel & company vehicles", "2": "Scope 2 · purchased electricity", "3": "Scope 3 · commuting, travel, waste",
};

export const getJSON = <T,>(url: string) => fetch(url).then((r) => (r.ok ? r.json() as Promise<T> : Promise.reject(new Error(`HTTP ${r.status}`))));

export function Caveat({ text }: { text: string }) {
  return <p role="note" className="mt-4 rounded-md border border-line px-3 py-2 text-xs text-muted"><span className="text-warn">Boundary: </span>{text}</p>;
}

/** Plain horizontal bars with the value beside each bar (one hue). */
export function Bars({ rows, fmt, max }: { rows: { key: string; label: string; value: number; sub?: string }[]; fmt: (v: number) => string; max?: number }) {
  const m = max ?? Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex justify-between gap-3 text-sm"><span className="truncate">{r.label}</span><span className="tabular-nums">{fmt(r.value)}</span></div>
          <div className="mt-1 h-1.5 rounded-full bg-line"><div className="h-1.5 rounded-full bg-accent" style={{ width: `${(r.value / m) * 100}%` }} /></div>
          {r.sub && <p className="mt-0.5 text-[11px] text-muted">{r.sub}</p>}
        </li>
      ))}
    </ul>
  );
}
