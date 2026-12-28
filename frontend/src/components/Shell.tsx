import { useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import type { Mode } from "../types";
import { Icon } from "./Icon";

export const MODES: { mode: Mode; label: string; home: string }[] = [
  { mode: "personal", label: "Personal", home: "/" },
  { mode: "campus", label: "Campus", home: "/campus" },
  { mode: "organization", label: "Organization", home: "/org" },
];

type Item = { to: string; label: string; icon: string; end?: boolean };
export const NAV: Record<Mode, { title: string; items: Item[] }> = {
  personal: {
    title: "My footprint",
    items: [
      { to: "/", label: "Home", icon: "home", end: true },
      { to: "/inputs", label: "Inputs", icon: "inputs" },
      { to: "/simulate", label: "What if…?", icon: "sliders" },
      { to: "/garden", label: "EcoGarden", icon: "leaf" },
      { to: "/insights", label: "History & insights", icon: "chart" },
      { to: "/settings", label: "Settings", icon: "settings" },
    ],
  },
  campus: {
    title: "Campus",
    items: [
      { to: "/campus", label: "Dashboard", icon: "home", end: true },
      { to: "/campus/bills", label: "Electricity bills", icon: "file" },
      { to: "/campus/rooms", label: "Buildings & equipment", icon: "building" },
      { to: "/campus/transport", label: "Transport", icon: "bus" },
      { to: "/campus/simulator", label: "Simulations", icon: "sliders" },
      { to: "/campus/plan", label: "Targets & planner", icon: "target" },
      { to: "/campus/labs", label: "Labs", icon: "chip" },
      { to: "/campus/report", label: "Reports", icon: "file" },
      { to: "/campus/settings", label: "Settings", icon: "settings" },
    ],
  },
  organization: {
    title: "Organization",
    items: [
      { to: "/org", label: "Dashboard", icon: "home", end: true },
      { to: "/org/bills", label: "Electricity bills", icon: "file" },
      { to: "/org/compare", label: "Facilities", icon: "compare" },
      { to: "/org/transport", label: "Fleet & commuting", icon: "bus" },
      { to: "/org/report", label: "Reports", icon: "file" },
      { to: "/org/settings", label: "Settings", icon: "settings" },
    ],
  },
};

export function modeOf(pathname: string): Mode {
  if (pathname.startsWith("/campus")) return "campus";
  if (pathname.startsWith("/org")) return "organization";
  return "personal";
}

function ModeSwitcher({ mode }: { mode: Mode }) {
  const nav = useNavigate();
  const idx = MODES.findIndex((m) => m.mode === mode);
  return (
    <div role="tablist" aria-label="Mode" className="relative grid grid-cols-3 rounded-full bg-panel-2 p-1 text-[13px] shadow-inner ring-1 ring-line">
      <span aria-hidden className="absolute inset-y-1 left-1 rounded-full bg-panel shadow-[var(--shadow-soft)] ring-1 ring-line transition-transform duration-300 ease-[cubic-bezier(.3,.7,.2,1)]"
        style={{ width: "calc((100% - 0.5rem) / 3)", transform: `translateX(${idx * 100}%)` }} />
      {MODES.map((m) => (
        <button key={m.mode} role="tab" aria-selected={m.mode === mode} onClick={() => nav(m.home)}
          className={`relative z-10 px-3 py-1.5 font-medium transition-colors sm:px-5 ${m.mode === mode ? "text-text" : "text-muted hover:text-text"}`}>
          {m.label}
        </button>
      ))}
    </div>
  );
}

function SideNav({ mode, onPick }: { mode: Mode; onPick?: () => void }) {
  const { user, signOut } = useAuth();
  const nav = NAV[mode];
  const m = mode === "personal" ? null : user?.memberships[mode];
  return (
    <div className="flex h-full flex-col">
      <div className="px-5 pb-4 pt-6">
        <p className="text-[11px] uppercase tracking-[0.22em] text-[#c9b48a]">{nav.title}</p>
        <p className="mt-1 truncate font-serif text-lg text-[#f3eee0]">{m ? m.institution_name : user?.name}</p>
        {m && <p className="mt-0.5 text-xs text-[#a9bba9]">{m.role === "admin" ? "Administrator" : "Verified member"}</p>}
      </div>
      <div className="mx-5 h-px bg-white/10" />
      <nav aria-label={`${nav.title} sections`} className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
        {nav.items.map((it) => (
          <NavLink key={it.to} to={it.to} end={it.end} onClick={onPick}
            className={({ isActive }) => `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] transition-all ${
              isActive ? "bg-white/[0.09] text-[#f6f0e1] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]" : "text-[#b9c6b8] hover:bg-white/[0.05] hover:text-[#f6f0e1]"}`}>
            {({ isActive }) => (<>
              <span className={`grid h-7 w-7 place-items-center rounded-lg transition-colors ${isActive ? "bg-[#d4b67a]/20 text-[#e6cf9c]" : "text-[#8fa58f] group-hover:text-[#cfdccc]"}`}>
                <Icon name={it.icon} size={16} />
              </span>
              {it.label}
            </>)}
          </NavLink>
        ))}
      </nav>
      <div className="space-y-1 px-3 pb-5">
        <NavLink to="/methodology" onClick={onPick} className="flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] text-[#9fb19f] hover:text-[#f6f0e1]">
          <Icon name="book" size={16} /> How we calculate
        </NavLink>
        <button onClick={signOut} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13px] text-[#9fb19f] hover:text-[#f6f0e1]">
          <Icon name="logout" size={16} /> Sign out
        </button>
      </div>
    </div>
  );
}

/** Carbon Aura mark: a gold double-stroke C (the aura) with a sage leaf in its opening.
 *  `light` = drawn on the dark forest panels (sidebar, sign-in hero); otherwise it follows the page theme. */
const C_OUTER = "M50.4 13.6A26 26 0 1 0 50.4 50.4";
const C_INNER = "M45.4 17.6A19.5 19.5 0 1 0 45.4 46.4";
const LEAF = "M33 50C34 37.5 43.5 27.5 58 24.5C58.4 38.5 49 48.5 33 50Z";
const RIB = "M34.8 48.2C40.8 40.8 46.8 34.3 54.2 28.6";

export function Mark({ size = 32, light = false }: { size?: number; light?: boolean }) {
  const gold = light ? "#DDBE7E" : "var(--logo-gold)";
  const leaf = light ? "#A9D3B4" : "var(--logo-leaf)";
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="shrink-0">
      <path d={C_OUTER} fill="none" stroke={gold} strokeWidth="3.6" strokeLinecap="round" />
      <path d={C_INNER} fill="none" stroke={gold} strokeWidth="2.6" strokeLinecap="round" opacity="0.85" />
      <path d={LEAF} fill={leaf} />
      <path d={RIB} fill="none" stroke={light ? "#143726" : "var(--logo-rib)"} strokeOpacity="0.35" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <Mark light={light} />
      <span className={`font-serif text-[20px] tracking-tight ${light ? "text-[#EEF3EA]" : "text-[var(--logo-text)]"}`}>Carbon Aura</span>
    </span>
  );
}

/** Light (cream and forest) / dark switch; remembered per browser. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const sysDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;
  const [dark, setDark] = useState(() => (document.documentElement.dataset.theme ?? (sysDark() ? "dark" : "light")) === "dark");
  const flip = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("ca-theme", next); } catch { /* storage blocked */ }
    setDark(!dark);
  };
  return (
    <button onClick={flip} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"}
      className={`grid h-8 w-8 place-items-center rounded-full text-muted ring-1 ring-line transition hover:text-text ${className}`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
        {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>
          : <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />}
      </svg>
    </button>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const mode = modeOf(pathname);
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);

  return (
    <div className="min-h-screen lg:pl-[264px]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-panel focus:px-3 focus:py-2">Skip to content</a>
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-[264px] bg-forest lg:block" style={{ backgroundImage: "linear-gradient(180deg, var(--color-forest) 0%, var(--color-forest-2) 100%)" }}>
        <div className="px-5 pt-5"><Logo light /></div>
        <div className="h-[calc(100%-56px)]"><SideNav mode={mode} /></div>
      </aside>
      {open && (
        <div className="no-print fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button aria-label="Close menu" className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setOpen(false)} />
          <aside className="rise absolute inset-y-0 left-0 w-[82%] max-w-[300px] bg-forest" style={{ backgroundImage: "linear-gradient(180deg, var(--color-forest), var(--color-forest-2))" }}>
            <div className="flex items-center justify-between px-5 pt-5"><Logo light />
              <button onClick={() => setOpen(false)} aria-label="Close menu" className="text-[#cfdccc]"><Icon name="x" /></button></div>
            <div className="h-[calc(100%-56px)]"><SideNav mode={mode} onPick={() => setOpen(false)} /></div>
          </aside>
        </div>
      )}
      <header className="no-print sticky top-0 z-20 border-b border-line/70 bg-ink/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <button className="rounded-lg p-1.5 text-muted hover:text-text lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Icon name="menu" /></button>
          <span className="lg:hidden"><span className="hidden sm:inline"><Logo /></span></span>
          <div className="flex flex-1 justify-center"><ModeSwitcher mode={mode} /></div>
          <ThemeToggle />
          <div className="hidden items-center gap-2 sm:flex">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-accent text-[13px] font-semibold text-ink" title={user?.email}>
              {(user?.name || "?").slice(0, 1).toUpperCase()}
            </span>
          </div>
        </div>
      </header>
      <div id="main" className="mx-auto max-w-6xl">{children}</div>
    </div>
  );
}
