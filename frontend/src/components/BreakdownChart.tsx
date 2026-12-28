import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EmissionLine } from "../types";
import { CATEGORY_LABEL, kg } from "../format";

interface Row { category: string; name: string; verified: number; unverified: number; total: string; endV: string; endU: string }

function rows(lines: EmissionLine[], includeUnverified: boolean): Row[] {
  const map = new Map<string, Row>();
  for (const l of lines) {
    const r = map.get(l.category) ?? { category: l.category, name: CATEGORY_LABEL[l.category] ?? l.category, verified: 0, unverified: 0, total: "", endV: "", endU: "" };
    if (l.flags.includes("unverified_factor")) r.unverified += l.kg;
    else r.verified += l.kg;
    map.set(l.category, r);
  }
  return [...map.values()]
    .map((r) => (includeUnverified ? r : { ...r, unverified: 0 }))
    // The value label sits on whichever segment ends the bar.
    .map((r) => {
      const total = kg(r.verified + r.unverified);
      return { ...r, total, endV: r.unverified > 0 ? "" : total, endU: r.unverified > 0 ? total : "" };
    })
    .filter((r) => r.verified + r.unverified > 0)
    .sort((a, b) => b.verified + b.unverified - (a.verified + a.unverified));
}

function Tip({ active, payload }: { active?: boolean; payload?: { payload: Row }[] }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <p className="font-medium">{r.name}: {kg(r.verified + r.unverified)}</p>
      {r.unverified > 0 && <p className="mt-1 text-warn">of which unverified: {kg(r.unverified)}</p>}
      <p className="mt-1 text-muted">Click for the formulas</p>
    </div>
  );
}

/** Category breakdown: one hue; the unverified part of a bar is hatched and labelled. */
export function BreakdownChart({ lines, includeUnverified, onSelect }: {
  lines: EmissionLine[]; includeUnverified: boolean; onSelect: (category: string) => void;
}) {
  const data = rows(lines, includeUnverified);
  if (!data.length) return <p className="text-sm text-muted">Nothing to show yet. Add some inputs below.</p>;
  const click = (d: unknown) => onSelect((d as { payload?: Row }).payload?.category ?? (d as Row).category);
  return (
    <div style={{ height: data.length * 52 + 16 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 64, bottom: 0, left: 0 }} barCategoryGap={14}>
          <defs>
            <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--color-accent)" opacity="0.25" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-accent)" strokeWidth="2" />
            </pattern>
          </defs>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="name" width={110} tickLine={false} axisLine={false}
            tick={{ fill: "var(--color-muted)", fontSize: 13 }} />
          <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
          <Bar dataKey="verified" stackId="a" fill="var(--color-accent)" radius={includeUnverified ? [4, 0, 0, 4] : 4}
            className="cursor-pointer" onClick={click} isAnimationActive={false}>
            <LabelList dataKey="endV" position="right" fill="var(--color-text)" fontSize={12} />
          </Bar>
          {includeUnverified && (
            <Bar dataKey="unverified" stackId="a" fill="url(#hatch)" radius={[0, 4, 4, 0]}
              className="cursor-pointer" onClick={click} isAnimationActive={false}>
              <LabelList dataKey="endU" position="right" fill="var(--color-text)" fontSize={12} />
            </Bar>
          )}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
