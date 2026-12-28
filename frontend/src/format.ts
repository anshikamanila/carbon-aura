export function kg(x: number): string {
  if (Math.abs(x) >= 1000) return `${(x / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} t`;
  return `${x.toLocaleString("en-IN", { maximumFractionDigits: x < 10 ? 2 : 1 })} kg`;
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;

export function monthLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

export const CATEGORY_LABEL: Record<string, string> = {
  electricity: "Electricity",
  transport: "Travel",
  fuel: "Cooking & fuel",
  waste: "Waste",
  fan: "Fans",
  lighting: "Lighting",
  ac: "Air conditioning",
  computing: "Computers & projectors",
  lab: "Lab equipment",
  kitchen: "Kitchen & coolers",
  server: "Servers",
};

export const SCOPE_TEXT: Record<number, string> = {
  1: "Scope 1: fuel burned directly (e.g. your LPG stove)",
  2: "Scope 2: electricity bought from the grid",
  3: "Scope 3: everything else, like trips in vehicles you don't own and waste",
};

export const inr = (x: number) => `₹${Math.round(x).toLocaleString("en-IN")}`;

/** Debounced async effect helper: runs fn 250 ms after deps settle, aborting stale calls. */
export function debounced(fn: (signal: AbortSignal) => Promise<void>, ms = 250) {
  const ctrl = new AbortController();
  const t = setTimeout(() => { fn(ctrl.signal).catch(() => undefined); }, ms);
  return () => { clearTimeout(t); ctrl.abort(); };
}
