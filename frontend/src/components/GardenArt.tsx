import { useEffect, useRef, useState } from "react";

// The EcoGarden. It grows with EcoPoints (stage 0–5 plus progress inside the stage) and is alive: the sky follows
// the time of day, clouds drift, grass sways, fireflies come out at night, and tapping it waters the plant.
// Purely decorative: it shows points earned, never a carbon or water figure. Motion stops with reduced motion.

const LEAF = "M0 0C6-7 16-8 22-4 16 2 6 3 0 0z";

type Sky = { top: string; bottom: string; sun: string; night: boolean };
function skyFor(h: number): Sky {
  if (h < 5 || h >= 20) return { top: "#16243a", bottom: "#2c3d4f", sun: "#f1ead2", night: true };
  if (h < 7) return { top: "#f4c9a4", bottom: "#f6e7cf", sun: "#f3b67a", night: false };
  if (h < 17) return { top: "#e8f0e2", bottom: "#f6efd9", sun: "#f2d48d", night: false };
  return { top: "#f0b48c", bottom: "#f6dcc0", sun: "#ee9b62", night: false };
}

export function GardenArt({ stage, progress = 0, size = 320, sky = true, interactive = false, streak = 0 }: {
  stage: number; progress?: number; size?: number; sky?: boolean; interactive?: boolean; streak?: number;
}) {
  const [hour, setHour] = useState(new Date().getHours());
  const [drops, setDrops] = useState<number[]>([]);
  const [burst, setBurst] = useState(0);
  const id = useRef(`g${Math.random().toString(36).slice(2, 8)}`).current;
  useEffect(() => { const t = setInterval(() => setHour(new Date().getHours()), 60_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const on = () => setBurst((b) => b + 1);       // DailyTargets fires this when points are earned
    window.addEventListener("cl:points", on);
    return () => window.removeEventListener("cl:points", on);
  }, []);

  const growth = Math.min(1, (stage + Math.min(progress, 0.999)) / 5);
  const stemH = 28 + growth * 132;
  const baseY = 236;
  const top = baseY - stemH;
  const leaves = Math.min(10, 1 + Math.floor(growth * 10));
  const isTree = stage >= 4;
  const s = skyFor(hour);
  const water = () => { if (!interactive) return; const k = Date.now(); setDrops((d) => [...d, k]); setTimeout(() => setDrops((d) => d.filter((x) => x !== k)), 1400); };

  return (
    <svg viewBox="0 0 320 280" width="100%" style={{ maxWidth: size, cursor: interactive ? "pointer" : undefined }} role={interactive ? "button" : "img"}
      tabIndex={interactive ? 0 : undefined} onClick={water} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && water()}
      aria-label={`EcoGarden at stage ${stage + 1} of 6${interactive ? ". Tap to water it." : ""}`} className="block select-none">
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={s.top} /><stop offset="1" stopColor={s.bottom} /></linearGradient>
        <linearGradient id={`${id}-soil`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7a5a3a" /><stop offset="1" stopColor="#4f3a26" /></linearGradient>
        <linearGradient id={`${id}-hill`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={s.night ? "#4a6350" : "#9db58c"} /><stop offset="1" stopColor={s.night ? "#2f4536" : "#6f8f5f"} /></linearGradient>
        <radialGradient id={`${id}-sun`} cx="0.5" cy="0.5" r="0.5"><stop offset="0" stopColor={s.sun} /><stop offset="1" stopColor={s.sun} stopOpacity="0" /></radialGradient>
        <linearGradient id={`${id}-water`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#9fc7c2" /><stop offset="1" stopColor="#5f9a94" /></linearGradient>
        <clipPath id={`${id}-clip`}><rect width="320" height="280" rx="28" /></clipPath>
      </defs>
      <g clipPath={`url(#${id}-clip)`}>
        {sky && <rect x="0" y="0" width="320" height="280" fill={`url(#${id}-sky)`} style={{ transition: "fill 2s" }} />}
        {s.night ? (
          <g aria-hidden>
            {[[40, 40], [90, 22], [140, 55], [200, 30], [280, 50], [250, 90], [60, 95], [170, 18]].map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={i % 3 ? 1 : 1.6} fill="#f6f0e1" className="twinkle" style={{ animationDelay: `${i * 0.4}s` }} />))}
            <circle cx="252" cy="58" r="16" fill="#f1ead2" /><circle cx="259" cy="53" r="14" fill={s.top} />
          </g>
        ) : (
          <circle cx="248" cy="62" r="46" fill={`url(#${id}-sun)`} opacity={0.5 + growth * 0.5} className="sun-pulse" />
        )}
        <g aria-hidden opacity={s.night ? 0.25 : 0.85}>
          <g className="cloud" style={{ animationDuration: "48s" }}><ellipse cx="60" cy="70" rx="26" ry="9" fill="#fffaf0" /><ellipse cx="76" cy="64" rx="16" ry="9" fill="#fffaf0" /></g>
          <g className="cloud" style={{ animationDuration: "70s", animationDelay: "-30s" }}><ellipse cx="150" cy="40" rx="20" ry="7" fill="#fffaf0" /><ellipse cx="162" cy="35" rx="12" ry="7" fill="#fffaf0" /></g>
        </g>
        <path d="M0 214 C60 192 120 200 170 210 S270 196 320 206 V280 H0z" fill={`url(#${id}-hill)`} opacity="0.6" />
        <path d="M0 236 C80 224 240 224 320 236 V280 H0z" fill={`url(#${id}-soil)`} />
        <g aria-hidden>
          {Array.from({ length: 26 }).map((_, i) => {
            const x = 6 + i * 12.2, hgt = 7 + ((i * 7) % 6);
            return <path key={i} d={`M${x} 233 q1.5 -${hgt / 2} ${i % 2 ? 3 : -2} -${hgt}`} stroke={s.night ? "#4f6b52" : "#5f7134"} strokeWidth="1.6" fill="none"
              strokeLinecap="round" className="grass" style={{ animationDelay: `${(i % 7) * 0.35}s` }} />;
          })}
        </g>

        {stage >= 5 && (
          <g aria-hidden>
            <ellipse cx="72" cy="250" rx="46" ry="10" fill={`url(#${id}-water)`} />
            <ellipse cx="62" cy="248" rx="10" ry="2" fill="#e8f2ee" opacity="0.7" className="ripple" />
          </g>
        )}

        {stage >= 2 && [[210, 1], [232, 0.8], [252, 1.1], [96, 0.9], [120, 1]].slice(0, stage >= 3 ? 5 : 3).map(([x, sc], i) => (
          <g key={i} transform={`translate(${x} ${baseY - 4}) scale(${sc})`}>
            <g className="sway" style={{ transformOrigin: "0 0", animationDelay: `${i * 0.6}s` }}>
              <path d="M0 0V-16" stroke="#5f7134" strokeWidth="1.6" />
              {[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cx="0" cy="-20" rx="3" ry="5.5" transform={`rotate(${a} 0 -16)`} fill={i % 2 ? "#e9c37a" : "#f1ede2"} />)}
              <circle cx="0" cy="-16" r="2.4" fill="#b5762a" />
            </g>
          </g>
        ))}

        <g key={burst} className={burst ? "grow-burst" : ""} style={{ transformOrigin: `160px ${baseY}px` }}>
          <g className="sway" style={{ transformOrigin: `160px ${baseY}px` }}>
            {stage === 0 && growth < 0.02 ? (
              <g><ellipse cx="160" cy={baseY - 2} rx="9" ry="6" fill="#8a6a45" /><path d="M160 228c0-6 3-10 8-11-1 6-4 10-8 11z" fill="#6f9b72" /></g>
            ) : (
              <g>
                <path d={`M160 ${baseY} C ${158 - growth * 6} ${baseY - stemH * 0.5}, ${162 + growth * 6} ${baseY - stemH * 0.75}, 160 ${top}`}
                  stroke={isTree ? "#6b4f35" : "#4f7f3c"} strokeWidth={3 + growth * (isTree ? 9 : 2)} fill="none" strokeLinecap="round" />
                {Array.from({ length: leaves }).map((_, i) => {
                  const tt = (i + 1) / (leaves + 1);
                  const y = baseY - stemH * (0.25 + tt * 0.72);
                  const left = i % 2 === 0;
                  const sc = 0.7 + growth * 0.9 - tt * 0.2;
                  return <path key={i} d={LEAF} fill={i % 3 === 0 ? "#3f7a55" : "#5d9a6c"} transform={`translate(160 ${y}) rotate(${left ? 200 : -20}) scale(${sc})`} />;
                })}
                {isTree && (
                  <g>
                    <ellipse cx="160" cy={top + 6} rx={50 + (stage - 4) * 12} ry={40 + (stage - 4) * 8} fill="#3f7a55" opacity="0.92" />
                    <ellipse cx="138" cy={top + 14} rx="30" ry="24" fill="#5d9a6c" opacity="0.9" />
                    <ellipse cx="184" cy={top - 2} rx="28" ry="22" fill="#4c8a60" opacity="0.95" />
                    {[[140, top - 6], [176, top + 18], [190, top - 14]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.2" fill="#e9c37a" />)}
                  </g>
                )}
                {!isTree && <path d={LEAF} fill="#6fae7e" transform={`translate(160 ${top}) rotate(-70) scale(${0.8 + growth})`} />}
              </g>
            )}
          </g>
        </g>
        {burst > 0 && (
          <g key={`s${burst}`} aria-hidden>
            {[[-26, -10], [24, -18], [-10, -34], [16, 6], [32, -40], [-34, -44]].map(([dx, dy], i) => (
              <g key={i} transform={`translate(${160 + dx} ${top + 20 + dy})`}>
                <path d="M0-5L1.4-1.4 5 0 1.4 1.4 0 5-1.4 1.4-5 0-1.4-1.4z" fill="#e6cf9c" className="sparkle" style={{ animationDelay: `${i * 70}ms` }} />
              </g>))}
          </g>
        )}

        {drops.map((k) => (
          <g key={k} aria-hidden>
            {[-18, -6, 6, 18].map((dx, i) => (
              <g key={i} transform={`translate(${160 + dx} ${Math.max(top - 40, 40)})`}>
                <path d="M0 0c-2.5 4-4 6.5-4 8.5a4 4 0 0 0 8 0c0-2-1.5-4.5-4-8.5z" fill="#7fb6d6" className="drop" style={{ animationDelay: `${i * 90}ms` }} />
              </g>))}
          </g>
        ))}

        {stage >= 3 && !s.night && (
          <g aria-hidden>
            <g className="butterfly-path"><g transform="translate(222 150)" className="flap">
              <path d="M0 0c-8-10-16-4-10 4 4 4 10 0 10-4zm0 0c8-10 16-4 10 4-4 4-10 0-10-4z" fill="#d79a46" /><path d="M0-4v10" stroke="#4f3a26" strokeWidth="1.2" />
            </g></g>
            {stage >= 5 && <g className="butterfly-path" style={{ animationDelay: "-5s", animationDuration: "14s" }}><g transform="translate(90 120) scale(.8)" className="flap">
              <path d="M0 0c-8-10-16-4-10 4 4 4 10 0 10-4zm0 0c8-10 16-4 10 4-4 4-10 0-10-4z" fill="#b8c9e8" /><path d="M0-4v10" stroke="#4f3a26" strokeWidth="1.2" />
            </g></g>}
          </g>
        )}
        {stage >= 4 && (
          <g aria-hidden transform={`translate(196 ${top - 20})`}><g className="hop">
            <path d="M0 0c4-6 12-6 15 0-4 3-10 4-15 0z" fill="#6b4f35" /><circle cx="13" cy="-2" r="1.2" fill="#f6f0e1" /><path d="M15 -1l5 1-5 1z" fill="#d4a24a" />
          </g></g>
        )}
        {streak >= 3 && (
          <g aria-hidden transform="translate(106 228)" className="crawl">
            <ellipse cx="0" cy="0" rx="5" ry="4" fill="#c2412d" /><path d="M0-4v8" stroke="#2b1d14" strokeWidth=".8" />
            <circle cx="-2" cy="-1" r=".9" fill="#2b1d14" /><circle cx="2" cy="1" r=".9" fill="#2b1d14" /><circle cx="0" cy="-4.5" r="1.8" fill="#2b1d14" />
          </g>
        )}
        {s.night && stage >= 1 && [[120, 190], [200, 170], [240, 205], [80, 175], [170, 150]].slice(0, 2 + stage).map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="2" fill="#f6e58d" className="firefly" style={{ animationDelay: `${i * 0.9}s` }} />))}
      </g>
    </svg>
  );
}
