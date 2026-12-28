// Small drifting leaves for hero surfaces. Decorative only (aria-hidden), positions are fixed so renders are stable,
// and prefers-reduced-motion hides them (index.css).
const SPOTS = [6, 14, 23, 31, 38, 47, 55, 62, 70, 77, 84, 91, 18, 66, 42, 88];

export function Leaves({ count = 8, color = "#9fd0ae" }: { count?: number; color?: string }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {SPOTS.slice(0, count).map((left, i) => (
        <svg key={i} className="leaf" width={10 + (i % 3) * 3} height={10 + (i % 3) * 3} viewBox="0 0 12 12"
          style={{ left: `${left}%`, ["--delay" as string]: `${(i * 1.7) % 9}s`, ["--dur" as string]: `${8 + (i % 4) * 2}s`,
            ["--dx" as string]: `${(i % 2 ? -1 : 1) * (20 + (i % 5) * 8)}px`, ["--rot" as string]: `${120 + i * 17}deg` }}>
          <path d="M1 11C1 5 4.5 1.5 11 1 10.6 7.4 7 11 1 11zM1 11l5-5" fill={i % 3 === 0 ? "#d4b67a" : color} fillOpacity={0.55} stroke="none" />
        </svg>
      ))}
    </div>
  );
}
