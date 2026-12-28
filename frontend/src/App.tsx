import { lazy, Suspense } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Shell } from "./components/Shell";
import Login from "./pages/Login";

// Each page is its own chunk, so the first screen loads less JavaScript.
const Home = lazy(() => import("./pages/personal/Home"));
const Inputs = lazy(() => import("./pages/personal/Inputs"));
const WhatIf = lazy(() => import("./pages/personal/WhatIf"));
const GardenPage = lazy(() => import("./pages/personal/GardenPage"));
const Insights = lazy(() => import("./pages/personal/Insights"));
const Settings = lazy(() => import("./pages/Settings"));
const CampusOverview = lazy(() => import("./pages/campus/CampusOverview"));
const TransportPage = lazy(() => import("./pages/campus/TransportPage"));
const CampusPage = lazy(() => import("./pages/Campus"));
const Simulator = lazy(() => import("./pages/Simulator"));
const Plan = lazy(() => import("./pages/Plan"));
const Report = lazy(() => import("./pages/Report"));
const Methodology = lazy(() => import("./pages/Methodology"));
const OrgOverview = lazy(() => import("./pages/org/OrgOverview"));
const OrgFacility = lazy(() => import("./pages/org/OrgFacility"));
const OrgCompare = lazy(() => import("./pages/org/OrgCompare"));
const BillScan = lazy(() => import("./pages/BillScan"));
const IotPlanner = lazy(() => import("./pages/IotPlanner"));
const Labs = lazy(() => import("./pages/campus/Labs"));
const BillsPage = lazy(() => import("./pages/campus/BillsPage"));
const JoinInstitution = lazy(() => import("./pages/JoinInstitution"));

function Member({ kind, children }: { kind: "campus" | "organization"; children: React.ReactNode }) {
  const { user } = useAuth();
  return user?.memberships[kind] ? <>{children}</> : <JoinInstitution kind={kind} />;
}

function Splash() {
  return <div className="grid min-h-screen place-items-center text-muted" role="status">Loading…</div>;
}

function Signed() {
  const { pathname } = useLocation();
  return (
    <Shell>
      <ErrorBoundary key={pathname}>
        <Suspense fallback={<p className="p-10 text-center text-muted" role="status">Loading…</p>}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/inputs" element={<Inputs />} />
            <Route path="/inputs/:section" element={<Inputs />} />
            <Route path="/simulate" element={<WhatIf />} />
            <Route path="/simulate/:tab" element={<WhatIf />} />
            <Route path="/garden" element={<GardenPage />} />
            <Route path="/insights" element={<Insights />} />
            <Route path="/insights/:tab" element={<Insights />} />
            <Route path="/settings" element={<Settings mode="personal" />} />
            <Route path="/bill" element={<BillScan />} />
            <Route path="/methodology" element={<Methodology />} />

            <Route path="/campus" element={<Member kind="campus"><CampusOverview /></Member>} />
            <Route path="/campus/rooms" element={<Member kind="campus"><CampusPage /></Member>} />
            <Route path="/campus/transport" element={<Member kind="campus"><TransportPage kind="campus" /></Member>} />
            <Route path="/campus/simulator" element={<Member kind="campus"><Simulator /></Member>} />
            <Route path="/campus/plan" element={<Member kind="campus"><Plan /></Member>} />
            <Route path="/campus/bills" element={<Member kind="campus"><BillsPage kind="campus" /></Member>} />
            <Route path="/campus/labs" element={<Member kind="campus"><Labs /></Member>} />
            <Route path="/campus/iot" element={<Member kind="campus"><IotPlanner /></Member>} />
            <Route path="/campus/report" element={<Member kind="campus"><Report /></Member>} />
            <Route path="/campus/settings" element={<Settings mode="campus" />} />

            <Route path="/org" element={<Member kind="organization"><OrgOverview /></Member>} />
            <Route path="/org/compare" element={<Member kind="organization"><OrgCompare /></Member>} />
            <Route path="/org/facility/:id" element={<Member kind="organization"><OrgFacility /></Member>} />
            <Route path="/org/bills" element={<Member kind="organization"><BillsPage kind="org" /></Member>} />
            <Route path="/org/transport" element={<Member kind="organization"><TransportPage kind="org" /></Member>} />
            <Route path="/org/report" element={<Member kind="organization"><Report /></Member>} />
            <Route path="/org/settings" element={<Settings mode="organization" />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </Shell>
  );
}

function Gate() {
  const { user, loading } = useAuth();
  if (loading) return <Splash />;
  return user ? <Signed /> : <Login />;
}

export default function App() {
  return <AuthProvider><Gate /></AuthProvider>;
}
