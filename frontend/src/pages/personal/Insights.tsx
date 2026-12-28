import { lazy, Suspense, useEffect, useState } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import { api } from "../../api";
import { Empty, PageTitle, btnGhost } from "../../components/kit";
import { ImpactCard } from "../../components/Impact";

const History = lazy(() => import("../History"));
const Month = lazy(() => import("../Personal"));

const TABS = [
  { id: "progress", label: "Progress", el: <History /> },
  { id: "month", label: "Month in detail", el: <Month /> },
];

export default function Insights() {
  const { tab = "progress" } = useParams();
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => { api.sample().then((s) => setHas(s.records.length > 0)).catch(() => setHas(false)); }, []);
  const cur = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <main className="px-4 pb-10 sm:px-8">
      <PageTitle kicker="Personal" title="History & insights">Month by month progress and what changed after an action. Ideas for what to do next live in What if.</PageTitle>
      {has && <ImpactCard />}
      <nav aria-label="Insights" className="no-scrollbar -mx-4 mt-6 flex gap-1 overflow-x-auto border-b border-line px-4">
        {TABS.map((t) => (
          <NavLink key={t.id} to={`/insights/${t.id}`} className={() => `shrink-0 border-b-2 px-3 pb-2.5 text-sm transition ${cur.id === t.id ? "border-accent text-text" : "border-transparent text-muted hover:text-text"}`}>{t.label}</NavLink>
        ))}
      </nav>
      <div className="-mx-4 sm:-mx-8">
        {has === false ? (
          <div className="mx-4 mt-8 sm:mx-8"><Empty title="No history yet" action={<Link to="/inputs" className={btnGhost}>Add inputs</Link>}>Add a month of inputs and your progress appears here.</Empty></div>
        ) : has === null ? <p className="p-8 text-center text-muted">Loading…</p> : (
          <Suspense fallback={<p className="p-8 text-center text-muted">Loading…</p>}>{cur.el}</Suspense>
        )}
      </div>
    </main>
  );
}
