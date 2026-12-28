import { useEffect, useState } from "react";
import { imports } from "../api";
import { Kicker, btnGhost, btnPrimary } from "./kit";

/** Connect the n8n Gmail workflow: a personal token the workflow sends as "Authorization: Bearer …". */
export function EmailImportSettings() {
  const [st, setSt] = useState<Awaited<ReturnType<typeof imports.status>> | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = () => imports.status().then(setSt).catch(() => undefined);
  useEffect(() => { load(); }, []);
  const when = (t: number | null) => (t ? new Date(t * 1000).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "never");
  const url = `${location.origin}${st?.endpoint ?? "/api/ingest/electricity-bill"}`;
  return (
    <section className="surface rounded-[28px] p-6 lg:col-span-2">
      <Kicker>Automation</Kicker>
      <h2 className="mt-1 font-serif text-2xl">Email bill import (n8n)</h2>
      <p className="mt-2 max-w-2xl text-sm text-muted">
        An n8n workflow reads electricity-bill PDFs from your Gmail, extracts the units, dates and amount, and sends only those fields here.
        Each bill waits on Home for you to check; it becomes a measured reading only when you confirm it.
      </p>
      <dl className="mt-4 grid grid-cols-[9rem_1fr] gap-y-1.5 text-sm">
        <dt className="text-muted">Status</dt><dd>{st?.connected ? "Connected" : "Not connected"}</dd>
        {st?.connected && (<><dt className="text-muted">Last used</dt><dd>{when(st.last_used_at)}</dd></>)}
        <dt className="text-muted">Waiting for review</dt><dd>{st?.pending ?? 0}</dd>
        <dt className="text-muted">Endpoint</dt><dd className="break-all font-mono text-xs">POST {url}</dd>
      </dl>
      {token && (
        <div role="status" className="mt-4 rounded-2xl bg-accent-soft p-4">
          <p className="text-sm font-medium">Your token (shown once)</p>
          <p className="mt-2 break-all rounded-xl bg-panel p-3 font-mono text-xs">{token}</p>
          <button className={`${btnGhost} mt-3`} onClick={() => navigator.clipboard?.writeText(token).then(() => setCopied(true))}>{copied ? "Copied" : "Copy token"}</button>
          <p className="mt-2 text-xs text-muted">Store it in n8n as a credential (Header Auth), not in the workflow JSON.</p>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <button className={btnPrimary} onClick={() => {
          if (st?.connected && !confirm("Create a new token? The current one stops working.")) return;
          imports.createToken().then((r) => { setToken(r.token); setCopied(false); load(); });
        }}>{st?.connected ? "Replace token" : "Create token"}</button>
        {st?.connected && <button className={btnGhost} onClick={() => { if (confirm("Disconnect? The workflow's requests will be refused.")) imports.revoke().then(() => { setToken(null); load(); }); }}>Disconnect</button>}
      </div>
    </section>
  );
}
