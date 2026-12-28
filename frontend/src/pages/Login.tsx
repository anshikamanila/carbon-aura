import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { auth } from "../api";
import { useAuth } from "../auth";
import { Logo, ThemeToggle } from "../components/Shell";
import { Leaves } from "../components/Leaves";
import type { InstitutionOut, Mode } from "../types";

const MODE_TEXT: Record<Mode, { title: string; who: string }> = {
  personal: { title: "Personal", who: "Your own footprint: travel, electricity, cooking gas and waste." },
  campus: { title: "Campus", who: "Students, staff and administrators of a registered campus." },
  organization: { title: "Organization", who: "Employees and administrators of a registered organisation." },
};

export const field = "w-full rounded-xl border border-line bg-panel px-3.5 py-2.5 text-[15px] text-text placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/10";
export const label = "mb-1.5 block text-[12px] font-medium uppercase tracking-[0.14em] text-muted";

export function RequestInstitution({ kind, onDone }: { kind: "campus" | "organization"; onDone?: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [state, setState] = useState<{ ok?: string; err?: string; busy?: boolean }>({});
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    setState({ busy: true });
    auth.request({ kind, institution_name: name, contact_email: email, message: msg })
      .then((r) => setState({ ok: r.next }))
      .catch((x: Error) => setState({ err: x.message }));
  };
  if (state.ok) return (
    <div role="status" className="rounded-xl bg-accent-soft p-4 text-sm text-text">
      <p className="font-medium">Request received.</p><p className="mt-1 text-muted">{state.ok}</p>
      {onDone && <button type="button" onClick={onDone} className="mt-3 text-accent underline">Back to sign in</button>}
    </div>
  );
  return (
    <form onSubmit={send} className="space-y-3 rounded-xl border border-dashed border-line p-4">
      <p className="text-sm text-muted">
        Your {kind === "campus" ? "campus" : "organisation"} is not registered with Carbon Aura yet, so no one can join it.
        An administrator can request registration below; we set up its email domain and access codes before anyone gets in.
      </p>
      <div><label className={label} htmlFor="rq-name">{kind === "campus" ? "Campus name" : "Organisation name"}</label>
        <input id="rq-name" required minLength={2} className={field} value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div><label className={label} htmlFor="rq-email">Administrator email</label>
        <input id="rq-email" required type="email" className={field} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <div><label className={label} htmlFor="rq-msg">Anything we should know (optional)</label>
        <textarea id="rq-msg" rows={2} className={field} value={msg} onChange={(e) => setMsg(e.target.value)} /></div>
      {state.err && <p role="alert" className="text-sm text-warn">{state.err}</p>}
      <div className="flex gap-3">
        <button disabled={state.busy} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-ink disabled:opacity-50">Send registration request</button>
        {onDone && <button type="button" onClick={onDone} className="text-sm text-muted underline">Cancel</button>}
      </div>
    </form>
  );
}

export default function Login() {
  const { setUser } = useAuth();
  const nav = useNavigate();
  const [mode, setMode] = useState<Mode>("personal");
  const [isNew, setIsNew] = useState(false);
  const [insts, setInsts] = useState<InstitutionOut[]>([]);
  const [inst, setInst] = useState<number | "none" | "">("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setInst(""); setErr(null);
    if (mode === "personal") return;
    auth.institutions(mode).then(setInsts).catch(() => setInsts([]));
  }, [mode]);

  const chosen = typeof inst === "number" ? insts.find((i) => i.id === inst) : undefined;
  const domainOk = !chosen || !email.includes("@") || chosen.email_domains.includes(email.split("@").pop()!.toLowerCase());

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (mode !== "personal" && !chosen) { setErr("Choose your institution, or request registration if it is not listed."); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) { setErr("Enter a valid email address."); return; }
    if (password.length < 8) { setErr("Password must be at least 8 characters."); return; }
    if (isNew && mode !== "personal" && !code.trim()) { setErr("Enter the access code from your administrator."); return; }
    setBusy(true);
    const body = { mode, email: email.trim(), password, name: name.trim(), institution_id: chosen?.id ?? null, access_code: code.trim() };
    (isNew ? auth.register(body) : auth.login(body))
      .then((p) => { setUser(p); nav(mode === "personal" ? "/" : mode === "campus" ? "/campus" : "/org", { replace: true }); })
      .catch((x: Error) => setErr(x.message))
      .finally(() => setBusy(false));
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="hero grain relative hidden overflow-hidden lg:block">
        <Leaves count={14} />
        <div className="relative flex h-full flex-col justify-between p-12">
          <Logo light />
          <div className="max-w-md">
            <p className="text-[12px] uppercase tracking-[0.3em] text-[#d4b67a]">Carbon intelligence</p>
            <h1 className="mt-4 font-serif text-5xl leading-[1.08] text-[#f6f0e1]">Your footprint has an aura.<br /><span className="italic text-[#e6cf9c]">Make it calmer.</span></h1>
            <p className="mt-5 text-[15px] leading-relaxed text-[#c5d2c3]">
              Bills from your inbox or a PDF, routes you take every week, and small daily habits become one honest number.
              Every figure comes from a deterministic engine using sourced Indian emission factors, with its formula,
              source and range one tap away. No AI model ever invents an emissions number.
            </p>
          </div>
          <p className="text-xs text-[#93a693]">No GPS, no bank linking. Institutions are visible only to their verified members.</p>
        </div>
      </section>

      <section className="flex items-center justify-center px-5 py-10">
        <ThemeToggle className="fixed right-4 top-4 z-10" />
        <div className="rise w-full max-w-[420px]">
          <div className="mb-8 lg:hidden"><Logo /></div>
          <h2 className="font-serif text-3xl">{isNew ? "Create your account" : "Welcome back"}</h2>
          <p className="mt-1.5 text-sm text-muted">{MODE_TEXT[mode].who}</p>

          <form onSubmit={submit} className="mt-7 space-y-4" noValidate>
            <div>
              <label className={label} htmlFor="mode">Sign in to</label>
              <select id="mode" className={field} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                <option value="personal">Personal</option>
                <option value="campus">Campus</option>
                <option value="organization">Organization</option>
              </select>
            </div>

            {mode !== "personal" && (
              <div>
                <label className={label} htmlFor="inst">{mode === "campus" ? "Your campus" : "Your organisation"}</label>
                <select id="inst" className={field} value={inst} onChange={(e) => setInst(e.target.value === "none" ? "none" : e.target.value ? Number(e.target.value) : "")}>
                  <option value="">Choose…</option>
                  {insts.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                  <option value="none">My {mode === "campus" ? "campus" : "organisation"} isn't listed</option>
                </select>
                {chosen && <p className="mt-1.5 text-xs text-muted">Accepted emails: {chosen.email_domains.map((d) => "@" + d).join(", ")}. An access code from your administrator is also required.</p>}
              </div>
            )}

            {inst === "none" && mode !== "personal" ? (
              <RequestInstitution kind={mode} onDone={() => setInst("")} />
            ) : (<>
              {isNew && (
                <div><label className={label} htmlFor="name">Your name</label>
                  <input id="name" className={field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div>
              )}
              <div>
                <label className={label} htmlFor="email">{mode === "personal" ? "Email" : "Institutional email"}</label>
                <input id="email" type="email" required className={field} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email"
                  aria-invalid={!domainOk} aria-describedby="email-hint" />
                {!domainOk && chosen && <p id="email-hint" className="mt-1.5 text-xs text-warn">{chosen.name} only accepts {chosen.email_domains.map((d) => "@" + d).join(" or ")} addresses.</p>}
              </div>
              <div>
                <label className={label} htmlFor="pw">Password{isNew && <span className="ml-1 normal-case tracking-normal text-muted">(8+ characters)</span>}</label>
                <input id="pw" type="password" required minLength={8} className={field} value={password} onChange={(e) => setPassword(e.target.value)}
                  autoComplete={isNew ? "new-password" : "current-password"} />
              </div>
              {mode !== "personal" && (
                <div>
                  <label className={label} htmlFor="code">Access code {isNew ? "" : "(first time only)"}</label>
                  <input id="code" className={field} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off"
                    placeholder={isNew ? "From your administrator" : "Leave empty if you have joined before"} required={isNew} />
                </div>
              )}
              {err && <p role="alert" className="rounded-xl bg-warn/10 px-3.5 py-2.5 text-sm text-warn">{err}</p>}
              <button disabled={busy || !domainOk} className="w-full rounded-full bg-cta py-3 text-[15px] font-medium text-cta-ink shadow-[var(--shadow-lift)] transition hover:brightness-110 disabled:opacity-50">
                {busy ? "Checking…" : isNew ? "Create account" : "Sign in"}
              </button>
              <p className="text-center text-sm text-muted">
                {isNew ? "Already have an account?" : "New to Carbon Aura?"}{" "}
                <button type="button" onClick={() => { setIsNew(!isNew); setErr(null); setPassword(""); }} className="font-medium text-accent underline-offset-4 hover:underline">
                  {isNew ? "Sign in" : "Create an account"}
                </button>
              </p>
            </>)}
          </form>
          <p className="mt-10 text-center text-xs text-muted">Demo accounts are listed in docs/DEMO_ACCOUNTS.md (sample, fictional institutions).</p>
        </div>
      </section>
    </div>
  );
}
