import { useEffect, useState } from "react";
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";
import type { EmissionLine } from "../types";
import { debounced, kg } from "../format";
import { DetailPanel, type Detail } from "../components/DetailPanel";
import { NumField, PageHeader } from "../components/ui";

interface Part { id: string; label: string; watts: number }
interface Row { label: string; group: "bench" | "room"; kwh: number; line: EmissionLine }

export default function IotPlanner() {
  const [parts, setParts] = useState<Part[]>([]);
  const [hours, setHours] = useState(3);
  const [items, setItems] = useState<Record<string, { count: number; on_pct: number }>>({ esp32: { count: 15, on_pct: 100 }, sensors: { count: 15, on_pct: 100 }, soldering: { count: 4, on_pct: 30 } });
  const [res, setRes] = useState<{ rows: Row[]; bench_kwh: number; room_kwh: number; note: string } | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  useEffect(() => { fetch("/api/ai/iot/catalog").then((r) => r.json()).then((d) => setParts(d.parts)); }, []);
  useEffect(() => debounced((signal) => fetch("/api/ai/iot/plan", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ hours, items: Object.entries(items).map(([part_id, v]) => ({ part_id, ...v })) }),
  }).then((r) => r.json()).then(setRes)), [hours, items]);

  const data = res?.rows.map((r) => ({ ...r, kgv: r.line.kg, text: r.line.kg < 1 ? `${(r.line.kg * 1000).toFixed(1)} g` : kg(r.line.kg) })) ?? [];
  return (
    <main className="mx-auto max-w-5xl px-4 pb-24">
      <PageHeader kicker="IoT lab" title="Your bench vs the room">
        Pick the boards and tools for one lab session. The bars compare them with the IoT lab's own fans, lights and AC for the same hours.
      </PageHeader>
      <div className="mt-6 grid gap-8 md:grid-cols-[1fr_1.3fr]">
        <div>
          <NumField label="Session length (hours)" step={0.5} min={0.5} value={hours} onChange={(v) => setHours(Math.max(0.5, Math.min(v, 12)))} />
          <table className="mt-4 w-full text-left text-xs">
            <thead className="text-muted"><tr><th className="py-1 font-normal">Part (assumed W)</th><th className="font-normal">Count</th><th className="font-normal">% on</th></tr></thead>
            <tbody>
              {parts.map((p) => {
                const v = items[p.id] ?? { count: 0, on_pct: 100 };
                const set = (patch: Partial<typeof v>) => setItems({ ...items, [p.id]: { ...v, ...patch } });
                return (
                  <tr key={p.id}>
                    <td className="py-1 pr-2">{p.label} <span className="text-muted">({p.watts} W)</span></td>
                    <td><input type="number" min={0} aria-label={`${p.label} count`} value={v.count} onChange={(e) => set({ count: Math.max(0, Number(e.target.value)) })} className="w-16 rounded border border-line bg-ink px-2 py-1" /></td>
                    <td><input type="number" min={0} max={100} aria-label={`${p.label} percent on`} value={v.on_pct} onChange={(e) => set({ on_pct: Math.min(100, Math.max(0, Number(e.target.value))) })} className="w-16 rounded border border-line bg-ink px-2 py-1" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div>
          {res && <p className="text-sm">Bench: <span className="text-accent">{(res.bench_kwh).toFixed(3)} kWh</span> · Room: {res.room_kwh.toFixed(2)} kWh for {hours} h</p>}
          <div className="mt-4" style={{ height: data.length * 40 + 16 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} layout="vertical" margin={{ top: 0, right: 72, bottom: 0, left: 0 }} barCategoryGap={10}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="label" width={170} tickLine={false} axisLine={false} tick={{ fill: "var(--color-muted)", fontSize: 11 }} />
                <Bar dataKey="kgv" radius={4} isAnimationActive={false} className="cursor-pointer" onClick={(d) => setDetail({ kind: "line", line: (d as unknown as { payload: Row }).payload.line })}>
                  {data.map((d) => <Cell key={d.label} fill={d.group === "room" ? "var(--ramp-3)" : "var(--ramp-1)"} />)}
                  <LabelList dataKey="text" position="right" fill="var(--color-text)" fontSize={11} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-xs text-muted"><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: "var(--ramp-1)" }} />your bench <span className="ml-3 mr-1 inline-block h-2 w-2 rounded-full" style={{ background: "var(--ramp-3)" }} />the room · {res?.note} Tap a bar for its formula.</p>
        </div>
      </div>
      <DetailPanel detail={detail} onClose={() => setDetail(null)} />
    </main>
  );
}
