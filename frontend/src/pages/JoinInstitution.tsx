import { useEffect, useState } from "react";
import { auth } from "../api";
import { useAuth } from "../auth";
import { Icon } from "../components/Icon";
import type { InstitutionOut } from "../types";
import { field, label, RequestInstitution } from "./Login";

/** Shown in Campus / Organization mode until the signed-in user is a verified member. Nothing of the institution is loaded before that. */
export default function JoinInstitution({ kind }: { kind: "campus" | "organization" }) {
  const { user, setUser } = useAuth();
  const [insts, setInsts] = useState<InstitutionOut[]>([]);
  const [inst, setInst] = useState<number | "none" | "">("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const word = kind === "campus" ? "campus" : "organisation";
  useEffect(() => { auth.institutions(kind).then(setInsts).catch(() => setInsts([])); }, [kind]);
  const chosen = typeof inst === "number" ? insts.find((i) => i.id === inst) : undefined;
  const domain = user?.email.split("@").pop() ?? "";
  const domainOk = !chosen || chosen.email_domains.includes(domain);

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true); setErr(null);
    auth.join({ kind, institution_id: chosen.id, access_code: code }).then(setUser).catch((x: Error) => setErr(x.message)).finally(() => setBusy(false));
  };

  return (
    <main className="px-4 pb-24 pt-10 sm:px-8">
      <div className="rise mx-auto max-w-lg">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-accent-soft text-accent"><Icon name={kind === "campus" ? "building" : "users"} size={22} /></span>
        <h1 className="mt-5 font-serif text-3xl">Join your {word}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          {kind === "campus" ? "Campus" : "Organization"} data is only shown to verified members. You need an email on the {word}'s domain
          <em> and</em> the access code from its administrator. You are signed in as <span className="text-text">{user?.email}</span>.
        </p>
        <form onSubmit={join} className="surface mt-7 space-y-4 rounded-2xl p-5">
          <div>
            <label className={label} htmlFor="j-inst">{kind === "campus" ? "Campus" : "Organisation"}</label>
            <select id="j-inst" className={field} value={inst} onChange={(e) => setInst(e.target.value === "none" ? "none" : e.target.value ? Number(e.target.value) : "")}>
              <option value="">Choose…</option>
              {insts.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              <option value="none">Mine isn't listed</option>
            </select>
          </div>
          {inst === "none" ? <RequestInstitution kind={kind} onDone={() => setInst("")} /> : (<>
            {chosen && !domainOk && (
              <p role="alert" className="rounded-xl bg-warn/10 px-3.5 py-2.5 text-sm text-warn">
                {chosen.name} only accepts {chosen.email_domains.map((d) => "@" + d).join(" or ")} accounts. Sign out and create an account with your institutional email.
              </p>
            )}
            <div>
              <label className={label} htmlFor="j-code">Access code</label>
              <input id="j-code" required className={field} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
            </div>
            {err && <p role="alert" className="text-sm text-warn">{err}</p>}
            <button disabled={busy || !chosen || !domainOk || !code} className="rounded-full bg-cta px-5 py-2.5 text-sm font-medium text-cta-ink disabled:opacity-50">
              {busy ? "Verifying…" : "Verify and join"}
            </button>
          </>)}
        </form>
      </div>
    </main>
  );
}
