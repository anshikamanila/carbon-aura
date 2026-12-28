// Small shared pieces for pages.
export function PageHeader({ kicker, title, children }: { kicker: string; title: string; children?: React.ReactNode }) {
  return (
    <header className="pt-8">
      <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-champagne">{kicker}</p>
      <h1 className="mt-2 font-serif text-[32px] leading-tight tracking-tight sm:text-[40px]">{title}</h1>
      {children && <div className="mt-2 text-[15px] text-muted">{children}</div>}
    </header>
  );
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="surface flex items-center justify-between gap-4 rounded-2xl px-4 py-3">
      <div>
        <p className="text-sm">{label}</p>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      <button role="switch" aria-checked={on} onClick={() => onChange(!on)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-line"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full transition-all ${on ? "left-[22px] bg-ink" : "left-0.5 bg-muted"}`} />
        <span className="sr-only">{label}</span>
      </button>
    </div>
  );
}

export function NumField({ label, value, onChange, step = 1, min = 0, flag }: {
  label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; flag?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted">{label}{flag && <span className="ml-1 text-warn">· {flag}</span>}</span>
      <input type="number" inputMode="decimal" min={min} step={step} value={value}
        onChange={(e) => onChange(Math.max(min, Number(e.target.value) || 0))}
        className="w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/10" />
    </label>
  );
}

export const Card = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`surface rounded-3xl p-5 sm:p-6 ${className}`}>{children}</div>
);
