import type { Dashboard, InputsResponse, InstitutionOut, Journey, Mode, Principal, RouteBook, Targets, TransportView, View, WhatIfBase, WhatIfResult } from "./types";
import type { PlanResponse, ReconcileResponse, Appliance, Campus, CampusChange, CampusComparison, CampusPrediction, Factor, Footprint, HistoryResponse, PersonalInputs, Prices, RankResponse, SampleProfile, TripModeResult } from "./types";

const FIELD: Record<string, string> = { email: "Email", password: "Password", name: "Name", access_code: "Access code", institution_id: "Institution",
  kwh: "Units (kWh)", quantity: "Quantity", period: "Month", day: "Date", kg: "Weight", scm: "Gas used" };

/** Turn any API error into one plain sentence (FastAPI validation lists, gateway errors, a server that is down). */
export function errorText(status: number, body: unknown): string {
  const d = (body as { detail?: unknown })?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) {
    return d.map((e) => {
      if (typeof e === "string") return e;
      const x = e as { loc?: (string | number)[]; msg?: string; type?: string; ctx?: { min_length?: number; pattern?: string } };
      const f = FIELD[String(x.loc?.[x.loc.length - 1] ?? "")] ?? "A field";
      if (x.type === "string_too_short") return `${f} must be at least ${x.ctx?.min_length} characters.`;
      if (x.type === "string_pattern_mismatch") return f === "Email" ? "Enter a valid email address." : `${f} is not in the right format.`;
      if (x.type === "missing") return `${f} is required.`;
      return `${f}: ${String(x.msg ?? "invalid").replace(/^Value error, /, "")}`;
    }).join(" ");
  }
  if (status === 502 || status === 503 || status === 504) return "Can't reach the Carbon Aura server right now (it may be restarting). Try again in a few seconds.";
  if (status === 429) return "Too many attempts. Wait a few minutes and try again.";
  if (status >= 500) return "Something went wrong on the server. Try again.";
  return `Request failed (HTTP ${status}).`;
}

async function json<T>(r: Response): Promise<T> {
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(errorText(r.status, body));
  }
  return r.json() as Promise<T>;
}

const offline = (e: unknown): never => {
  if ((e as Error)?.name === "AbortError") throw e;
  throw new Error("Can't reach the Carbon Aura server. Check that it is running, then try again.");
};
const post = (url: string, body: unknown, signal?: AbortSignal) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal }).catch(offline);

export const api = {
  factors: () => fetch("/api/factors").then((r) => json<{ count: number; factors: Factor[] }>(r)),
  sample: () => fetch("/api/personal/sample").then((r) => json<SampleProfile>(r)),
  calculate: (inputs: PersonalInputs, signal?: AbortSignal) =>
    fetch("/api/personal/calculate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(inputs),
      signal,
    }).then((r) => json<Footprint>(r)),
  history: (verifiedOnly: boolean) => fetch(`/api/history?verified_only=${verifiedOnly}`).then((r) => json<HistoryResponse>(r)),
  saveMonth: (inputs: PersonalInputs) => post("/api/history", { inputs }).then((r) => json<{ saved: string }>(r)),
  trips: (q: { distance_km: number; occupancy: number; days_per_week: number }, signal?: AbortSignal) =>
    post("/api/trips/compare", q, signal).then((r) => json<{ results: TripModeResult[]; notes: string[] }>(r)),
  rank: (q: { inputs: PersonalInputs; prices?: Prices; combine: string[] }, signal?: AbortSignal) =>
    post("/api/actions/rank", q, signal).then((r) => json<RankResponse>(r)),
  campus: () => fetch("/api/campus").then((r) => json<{ campus: Campus; is_sample: boolean; catalog: Appliance[] }>(r)),
  predict: () => post("/api/campus/predict", {}).then((r) => json<CampusPrediction>(r)),
  compareCampus: (changes: CampusChange[], signal?: AbortSignal) =>
    post("/api/scenarios/compare", { changes }, signal).then((r) => json<CampusComparison>(r)),
  reconcile: (threshold: number, signal?: AbortSignal) =>
    post("/api/campus/reconcile", { threshold }, signal).then((r) => json<ReconcileResponse>(r)),
  plan: (target_pct: number, tariff_inr_per_kwh: number | null, signal?: AbortSignal) =>
    post("/api/campus/plan-target", { target_pct, tariff_inr_per_kwh }, signal).then((r) => json<PlanResponse>(r)),
  measure: (roomId: string, loadId: string, watts: number) =>
    post(`/api/campus/rooms/${roomId}/loads/${loadId}/measure`, { watts }).then((r) => json<{ watts: number }>(r)),
};

// ---- Redesign: accounts, personal dashboard, routes, inputs, targets, what-if, transport ----

/** Any 401 from the API means the session ended: tell the app, which shows the sign-in screen. */
async function j<T>(p: Promise<Response>): Promise<T> {
  const r = await p;
  if (r.status === 401) window.dispatchEvent(new Event("cl:signed-out"));
  return json<T>(r);
}
const put = (url: string, body: unknown) =>
  fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const auth = {
  me: () => fetch("/api/auth/me").then((r) => (r.ok ? (r.json() as Promise<Principal>) : null)),
  institutions: (kind: "campus" | "organization") => j<InstitutionOut[]>(fetch(`/api/institutions?kind=${kind}`)),
  login: (b: { mode: Mode; email: string; password: string; institution_id?: number | null; access_code?: string }) => post("/api/auth/login", b).then((r) => json<Principal>(r)),
  register: (b: { mode: Mode; email: string; password: string; name?: string; institution_id?: number | null; access_code?: string }) => post("/api/auth/register", b).then((r) => json<Principal>(r)),
  join: (b: { kind: "campus" | "organization"; institution_id: number; access_code: string }) => j<Principal>(post("/api/auth/join", b)),
  logout: () => post("/api/auth/logout", {}),
  request: (b: { kind: "campus" | "organization"; institution_name: string; contact_email: string; message: string }) =>
    post("/api/institutions/requests", b).then((r) => json<{ received: boolean; next: string }>(r)),
};

export const me = {
  dashboard: (view: View, day?: string) => j<Dashboard>(fetch(`/api/me/dashboard?view=${view}${day ? `&day=${day}` : ""}`)),
  routes: () => j<RouteBook>(fetch("/api/me/routes")),
  saveRoutes: (b: RouteBook) => j<{ saved: number }>(put("/api/me/routes", b)),
  journeys: (start: string, end: string) => j<{ journeys: Journey[] }>(fetch(`/api/me/journeys?start=${start}&end=${end}`)),
  logJourney: (b: { day: string; route_id: string; status: string; legs?: unknown[] }) => j<{ journeys: Journey[] }>(post("/api/me/journeys", b)),
  inputs: () => j<InputsResponse>(fetch("/api/me/inputs")),
  addElectricity: (b: { period: string; kwh: number; provenance: string; bill_amount_inr?: number | null; replace?: boolean }) => j<{ saved: string }>(post("/api/me/inputs/electricity", b)),
  addLpg: (b: { day: string; kg: number; provenance: string }) => j<{ saved: string }>(post("/api/me/inputs/lpg-refill", b)),
  addPng: (b: { period: string; scm: number; provenance: string; replace?: boolean }) => j<{ saved: string }>(post("/api/me/inputs/png", b)),
  addWaste: (b: { period: string; kg: number; provenance: string }) => j<{ saved: string }>(post("/api/me/inputs/waste", b)),
  remove: (b: { period: string; field: string; fuel_id?: string }) => j<{ removed: string }>(post("/api/me/inputs/remove", b)),
  loadSample: () => j<{ loaded: number }>(post("/api/me/load-sample", {})),
  clear: () => j<{ cleared: boolean }>(post("/api/me/clear", {})),
  targets: (day?: string) => j<Targets>(fetch(`/api/me/targets${day ? `?day=${day}` : ""}`)),
  chooseTargets: (day: string, keys: string[]) => j<Targets>(put("/api/me/targets", { day, target_keys: keys })),
  complete: (id: number, completed: boolean) => j<Targets>(post(`/api/me/targets/${id}/complete`, { completed })),
  whatifBase: () => j<WhatIfBase>(fetch("/api/me/whatif/base")),
  whatif: (b: { changes: { type: string; params: Record<string, unknown> }[]; months: number }, signal?: AbortSignal) => j<WhatIfResult>(post("/api/me/whatif", b, signal)),
};

export const transport = {
  get: (kind: "campus" | "org") => j<TransportView>(fetch(`/api/${kind}/transport`)),
  compare: (kind: "campus" | "org", changes: unknown[], signal?: AbortSignal) =>
    j<{ baseline: TransportView["result"]; scenario: TransportView["result"]; saved_kg: number; saved_pct: number }>(post(`/api/${kind}/transport/compare`, { changes }, signal)),
  save: (kind: "campus" | "org", t: unknown) => j<TransportView>(put(`/api/${kind}/transport`, t)),
};

// ---- Email bill import (n8n) ----
export interface ImportedBill { id: number; kind: "electricity" | "lpg" | "png"; unit: string; quantity: number | null; source: string; source_label: string; provider: string; period_start: string; period_end: string; kwh: number | null; amount_inr: number | null; issues: string[]; status: string; received_at: number }
export const imports = {
  status: () => j<{ connected: boolean; created_at: number | null; last_used_at: number | null; pending: number; endpoint: string }>(fetch("/api/me/integrations")),
  createToken: () => j<{ token: string; note: string }>(post("/api/me/integrations/token", {})),
  revoke: () => j<{ revoked: boolean }>(fetch("/api/me/integrations/token", { method: "DELETE" })),
  pending: (kind?: string) => j<{ imports: ImportedBill[] }>(fetch(`/api/me/imports?status=pending${kind ? `&kind=${kind}` : ""}`)),
  confirm: (id: number, b: { period_start?: string | null; period_end: string; kwh?: number | null; quantity?: number | null; amount_inr: number | null; replace?: boolean }) =>
    j<{ saved_period: string }>(post(`/api/me/imports/${id}/confirm`, b)),
  reject: (id: number) => j<{ rejected: number }>(post(`/api/me/imports/${id}/reject`, {})),
};

// ---- PDF bill reader (→ review queue) and road distance ----
export interface BillReading { source: "text" | "ocr"; status: "checked" | "review"; monthly_kwh: number; checks: { name: string; ok: boolean | null; detail: string }[]; warnings: string[];
  fields: { kwh: number; amount_inr: number | null; tariff: string | null; period_start: string | null; period_end: string | null; period_days: number | null } }
export const tools = {
  billPdf: (file: File) => { const fd = new FormData(); fd.append("file", file); return j<{ status: string; id: number; reading: BillReading; message?: string }>(fetch("/api/me/bill/pdf", { method: "POST", body: fd })); },
  routeDistance: (origin: string, destination: string, coords: { origin_lat?: number; origin_lon?: number; destination_lat?: number; destination_lon?: number } = {}) =>
    j<{ provider: string; distance_km: number; basis: string; matched_origin: string | null; matched_destination: string | null }>(post("/api/me/route-distance", { origin, destination, ...coords })),
  placeSearch: (q: string) => j<{ results: { address: string; lat: number; lon: number }[] }>(fetch(`/api/me/places/search?q=${encodeURIComponent(q)}`)),
};

// ---- Gas imports, demo portal, what-if → targets, coach, labs, dashboards ----
export type BillKind = "electricity" | "lpg" | "png";
export interface Coach { has_data: boolean; projection_kg: number; range_kg: [number, number]; trend_pct: number; months: { period: string; kg: number }[];
  top_actions: { id: string; label: string; kg_year: number; kg_day: number; effort: string }[]; biggest: string | null; text: string; source: string; note: string; ai_available?: boolean }
export interface TodaySwap { route_id: string; name: string; km: number; status: string; current_mode: string; kg: number; options: { mode: string; kg: number; saved_kg: number }[] }
export interface Budget { predicted_kg: number; goal_kg: number; used_kg: number; remaining_kg: number; over_kg: number; pace_gap_kg: number; months_measured: string[]; goal_note: string }
export interface CampusOverviewData { name: string; is_sample: boolean; year: number; budget: Budget; scopes: Record<string, number>; scope3_note: string;
  heatmap: { rows: { name: string; kw: number[]; kg_per_hour: number[] }[]; hours: number[]; now_hour: number; now_minute: number; updated: string; weekday: string; note: string };
  buildings: { name: string; kg: number }[]; summary: import("./types").Summary; kwh: number }
export interface OrgOverviewData { name: string; is_sample: boolean; year: number; budget: Budget; scopes: Record<string, number>;
  heatmap: { rows: { name: string; kg: number[] }[]; months: string[]; now_month: string; updated: string; note: string }; facilities: { name: string; kg: number }[] }
export interface LabEquipment { id: string; label: string; watts: number; count: number; duty: number; measured?: boolean }
export interface LabType { id: string; label: string; rooms: string[]; equipment: LabEquipment[] }
export interface LabResult { rows: { id: string; label: string; kwh: number; kg: number }[]; equipment_kwh: number; ac_kwh: number; kwh: number; kg: number; ac_kg: number }

export const hub = {
  gasPdf: (file: File) => { const fd = new FormData(); fd.append("file", file); return j<{ status: string; id: number; reading: { kind: string; quantity: number | null; supplier: string; period_end: string } }>(fetch("/api/me/gas-bill/pdf", { method: "POST", body: fd })); },
  portal: (kind: BillKind) => j<{ kind: string; simulated: boolean; note: string; provider: string; bills: { period_start: string; period_end: string; quantity: number; amount_inr: number }[] }>(fetch(`/api/me/portal/demo?kind=${kind}`)),
  portalImport: (kind: BillKind, index: number) => j<{ status: string; id: number }>(post("/api/me/portal/demo/import", { kind, index })),
  addTarget: (b: { day: string; key: string; label: string; category: string; est_kg: number }) => j<import("./types").Targets>(post("/api/me/targets/add", b)),
  today: () => j<{ day: string; journeys: TodaySwap[]; note: string }>(fetch("/api/me/whatif/today")),
  coach: (ai = true) => j<Coach>(fetch(`/api/me/coach?ai=${ai}`)),
  campusOverview: () => j<CampusOverviewData>(fetch("/api/campus/overview")),
  orgOverview: () => j<OrgOverviewData>(fetch("/api/org/overview")),
  setGoal: (goal_kg: number | null) => j<{ goal_kg: number | null }>(put("/api/campus/goal", { goal_kg })),
  labs: () => j<{ lab_types: LabType[]; ac_cop: { value: number; note: string }; note: string; campus_labs: { id: string; name: string }[] }>(fetch("/api/campus/labs")),
  labsCompare: (baseline: unknown, scenario: unknown, signal?: AbortSignal) => j<{ baseline: LabResult; scenario: LabResult; saved_kg: number; saved_pct: number }>(post("/api/campus/labs/compare", { baseline, scenario }, signal)),
};

// ---- Daily check-ins, monthly goal, bill cross-check alerts, AI target order ----
export interface HomeSetup { household: number; goal_pct: number; cooking: { fuel: "lpg" | "png"; meals: { id: string; label: string; usual_min: number }[] };
  appliances: { id: string; label: string; watts: number; duty: number; usual_hours: number }[]; waste: { composting: boolean } }
export interface CheckItem { kind: string; item_id: string; label: string; usual: number; value: number; confirmed: boolean; unit: string }
export interface CheckDay { has_home: boolean; day: string; categories?: Record<string, { kg: number; items: CheckItem[]; lines: import("./types").EmissionLine[] }>;
  rates?: { lpg_kg_per_hour: number; lpg_source: string; calibration: Record<string, number>; calibration_note: Record<string, string> } }
export interface Goal { has_goal: boolean; goal_pct?: number; baseline_period?: string; baseline_kg?: number; month_target_kg?: number; cut_month_kg?: number;
  cut_week_kg?: number; cut_day_kg?: number; claimed_month_kg?: number; days_in_month?: number; day_of_month?: number; on_track?: boolean; note: string }
export interface AlertItem { id: number; period: string; category: string; points: number; reason: string; seen: boolean; detail: Record<string, number | string> }
export const daily = {
  home: () => j<{ has_home: boolean; home: HomeSetup; chips: { meal_minutes: number[]; appliance_hours: number[]; waste_levels: Record<string, number> }; notes: Record<string, string> }>(fetch("/api/me/home")),
  saveHome: (h: HomeSetup) => j<{ saved: boolean }>(put("/api/me/home", h)),
  day: (day: string) => j<CheckDay>(fetch(`/api/me/checkins?day=${day}`)),
  check: (b: { day: string; kind: string; item_id: string; value: number | null }) => j<CheckDay>(post("/api/me/checkins", b)),
  asUsual: (day: string) => j<CheckDay>(post(`/api/me/checkins/confirm-all?day=${day}`, {})),
  goal: (day?: string) => j<Goal>(fetch(`/api/me/goal${day ? `?day=${day}` : ""}`)),
  alerts: () => j<{ alerts: AlertItem[] }>(fetch("/api/me/alerts")),
  seen: (id: number) => j<{ seen: number }>(post(`/api/me/alerts/${id}/seen`, {})),
  aiOrder: (day: string) => j<{ order: string[]; notes: Record<string, string>; source: string }>(fetch(`/api/me/targets/ai?day=${day}`)),
};

// ---- Campus / organisation bills (admins add and confirm) ----
export interface InstBills { can_edit: boolean; facilities: { id: string; name: string; linked_campus: boolean }[];
  recorded: { period: string; kwh: number; facility_id: string; facility: string }[];
  pending: { id: number; facility_id: string; source: string; source_label: string; provider: string; period_start: string; period_end: string; kwh: number | null; amount_inr: number | null; issues: string[]; received_at: number }[] }
export const instBills = {
  list: (k: "campus" | "org") => j<InstBills>(fetch(`/api/${k}/bills`)),
  pdf: (k: "campus" | "org", file: File, facility_id = "") => { const fd = new FormData(); fd.append("file", file); if (k === "org") fd.append("facility_id", facility_id);
    return j<{ status: string; id: number; reading: BillReading }>(fetch(`/api/${k}/bills/pdf`, { method: "POST", body: fd })); },
  manual: (k: "campus" | "org", b: { period: string; kwh: number; facility_id?: string; replace?: boolean }) => j<{ saved_period: string }>(post(`/api/${k}/bills/manual`, b)),
  confirm: (k: "campus" | "org", id: number, b: { period_end: string; kwh: number; facility_id?: string; replace?: boolean }) => j<{ saved_period: string }>(post(`/api/${k}/bills/imports/${id}/confirm`, b)),
  reject: (k: "campus" | "org", id: number) => j<{ rejected: number }>(post(`/api/${k}/bills/imports/${id}/reject`, {})),
};

// ---- Privacy: AI switch, export, delete ----
export const privacy = {
  get: () => j<{ ai_off: boolean; ai_available: boolean; sent_to_ai: string; stored: string }>(fetch("/api/me/privacy")),
  set: (ai_off: boolean) => j<{ ai_off: boolean }>(put("/api/me/privacy", { ai_off })),
  exportUrl: "/api/me/export",
  remove: (password: string) => j<{ deleted: boolean }>(post("/api/me/account/delete", { password })),
};
