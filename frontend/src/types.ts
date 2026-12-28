// Mirrors the backend Pydantic models (backend/app/engine/*.py).
export type Provenance = "measured" | "entered" | "assumed";
export type Quality = "official" | "derived" | "unverified";

export interface Factor {
  id: string;
  label: string;
  category: string;
  scope: 1 | 2 | 3;
  value: number;
  unit: string;
  quality: Quality;
  source_name: string;
  source_url: string;
  source_year: number;
  notes: string;
}

export interface FactorRef extends Omit<Factor, "category" | "scope"> {
  scope: number;
  period_note: string;
}

export interface EmissionLine {
  activity_id: string;
  kind: string;
  category: string;
  label: string;
  kg: number;
  low: number;
  high: number;
  band: number;
  abs_uncertainty: number;
  formula: string;
  scope: number;
  provenance: Provenance;
  factor: FactorRef;
  flags: string[];
  occupancy: number | null;
}

export interface CategoryShare { category: string; kg: number; share: number }

export interface Summary {
  total_kg: number;
  low: number;
  high: number;
  by_category: CategoryShare[];
  biggest_source: CategoryShare | null;
  top_contributors: string[];
  provenance_share: Record<Provenance, number>;
  line_ids: string[];
}

export interface Footprint {
  period: string;
  unit: string;
  lines: EmissionLine[];
  all: Summary;
  verified_only: Summary;
  unverified_kg: number;
}

export interface ElectricityInput { kwh: number; provenance: Provenance; bill_amount_inr: number | null; green_tariff: boolean; source?: string }
export interface TripInput {
  id: string; label: string; mode: string; factor_id: string;
  one_way_km: number; days_per_week: number; occupancy: number; round_trip: boolean; provenance: Provenance;
}
export interface FuelInput { id: string; factor_id: string; quantity: number; provenance: Provenance }
export interface WasteInput { kg: number; factor_id: string; provenance: Provenance }
export interface PersonalInputs {
  period: string;
  electricity: ElectricityInput | null;
  trips: TripInput[];
  fuels: FuelInput[];
  waste: WasteInput | null;
}

export interface SampleProfile {
  profile: { id: number; name: string; is_sample: boolean };
  records: { period: string; is_sample: boolean; inputs: PersonalInputs }[];
}

export interface HistoryMonth { period: string; total_kg: number; low: number; high: number; by_category: Record<string, number> }
export interface PeriodStats { months: string[]; avg_kg: number; avg_by_category: Record<string, number> }
export interface HistoryResponse {
  profile: { id: number; name: string; is_sample: boolean };
  months: HistoryMonth[];
  markers: { action_id: string; label: string; period: string }[];
  before_after: { split_period: string; before: PeriodStats; after: PeriodStats; change_kg: number; change_pct: number; note: string } | null;
}

export interface TripModeResult { factor_id: string; label: string; per_trip: number; per_day: number; per_month: number; per_year: number; line: EmissionLine }

export interface Assumption { name: string; value: number; unit: string; quality: string; note: string }
export interface RankedAction {
  id: string; label: string; description: string; effort: "Easy" | "Medium" | "Hard";
  co2_saved_kg_year: number; rupees_saved_year: number | null; capex_inr: number; annualised_cost_inr: number;
  payback_years: number | null; inr_per_tonne: number | null; assumptions: Assumption[]; formula: string;
}
export interface Prices { tariff_inr_per_kwh: number; lpg_inr_per_kg: number }
export interface RankResponse {
  ranked: RankedAction[]; top3: string[]; prices: Prices;
  combined: { action_ids: string[]; co2_saved_kg_year: number; rupees_saved_year: number | null; naive_sum_kg_year: number } | null;
}

export interface Appliance { id: string; label: string; category: string; watts: number; duty_cycle: number; quality: string; note: string }
export interface Load { id: string; appliance_id: string; count: number; watts: number; watts_provenance: Provenance; duty_cycle: number; hours_per_day: number; calendar: string }
export interface Room { id: string; name: string; type: string; loads: Load[] }
export interface Campus { name: string; year_label: string; on_date: string; calendars: Record<string, number>; rooms: Room[] }
export interface LoadResult { load_id: string; appliance_id: string; label: string; category: string; count: number; watts: number; hours_per_day: number; days: number; kwh: number; line: EmissionLine }
export interface RoomResult { id: string; name: string; type: string; building?: string; kwh: number; kg: number; low: number; high: number; rank: number; loads: LoadResult[] }
export interface CampusPrediction { kwh: number; rooms: RoomResult[]; site_lines: EmissionLine[]; summary: Summary; by_scope: Record<string, number> }
export interface CampusChange { op: string; room_id?: string; load_id?: string; category?: string; value?: number; from_appliance?: string; to_appliance?: string }
export interface CampusComparison {
  baseline_kg: number; scenario_kg: number; saved_kg: number; saved_pct: number; baseline_kwh: number; scenario_kwh: number;
  rooms: { id: string; name: string; baseline_kg: number; scenario_kg: number; saved_kg: number }[];
}

export interface Reconciliation { label: string; predicted_kwh: number; actual_kwh: number; gap_kwh: number; gap_pct: number; threshold: number; flagged: boolean; questions: string[] }
export interface ReconcileResponse { note: string; annual: Reconciliation; months: Reconciliation[]; threshold_is_default: boolean }
export interface CampusActionResult { id: string; label: string; effort: string; co2_saved_kg_year: number; kwh_saved_year: number; rupees_saved_year: number; capex_inr: number; inr_per_tonne: number; payback_years: number | null }
export interface PlanResponse {
  target_pct: number; baseline_kg: number; reachable: boolean; achieved_kg: number; achieved_pct: number; message: string;
  steps: { action_id: string; label: string; inr_per_tonne: number; combined_saved_kg: number; combined_pct: number }[];
  actions: CampusActionResult[]; tariff_inr_per_kwh: number; default_tariff: number;
  library: { id: string; assumptions: { name: string; value: number; unit: string; note: string }[] }[];
}

// ---- Accounts, personal dashboard, routes, targets, transport ----
export type Mode = "personal" | "campus" | "organization";
export interface MembershipOut { kind: "campus" | "organization"; institution_id: number; institution_name: string; role: "member" | "admin"; doc_id: number; is_sample: boolean }
export interface Principal { user_id: number; email: string; name: string; profile_id: number; is_sample: boolean; memberships: Partial<Record<"campus" | "organization", MembershipOut>> }
export interface InstitutionOut { id: number; kind: "campus" | "organization"; name: string; email_domains: string[]; is_sample: boolean }

export type View = "daily" | "weekly" | "monthly";
export type CatStatus = "measured" | "entered" | "estimated" | "pro_rated" | "predicted" | "from_routes" | "from_checkins" | "no_data";
export interface Leg { mode: string; factor_id?: string | null; km: number; occupancy?: number }
export interface Route { id: string; name: string; origin?: string; destination?: string; outbound: Leg[]; return_legs?: Leg[] | null; weekdays: number[]; frequency?: "weekly" | "alternate_weeks"; starts?: string | null; exceptions: string[] }
export interface Place { label: string; address: string; lat?: number | null; lon?: number | null }
export interface RouteBook { routes: Route[]; holidays: string[]; places?: Place[] }
export type JourneyStatus = "expected" | "confirmed" | "corrected" | "not_taken" | "exception";
export interface Journey { route_id: string; name: string; day: string; status: JourneyStatus; kg: number; legs: { direction: "outbound" | "return"; leg: Leg; kg: number; line: EmissionLine | null }[] }
export interface CategoryResult { key: "travel" | "electricity" | "cooking_gas" | "waste"; label: string; kg: number; low: number; high: number; status: CatStatus; basis: string; lines: EmissionLine[]; notes: string[] }
export interface DashWindow { window: { view: View; start: string; end: string; label: string }; total_kg: number; low: number; high: number; categories: CategoryResult[]; provenance_share: Record<Provenance, number>; predicted_share: number; journeys: Journey[] }
export interface Dashboard { has_data: boolean; is_sample: boolean; current: DashWindow; previous: { label: string; total_kg: number }; baseline_kg: number | null; baseline_note: string; trend: { label: string; start: string; total_kg: number; by_category: Record<string, number> }[] }

export interface Suggestion { habit_id: string; target_key: string; label: string; category: string; est_kg: number; basis: string; quality: string; done_last_7: number }
export interface SelectedTarget { id: number; target_key: string; habit_id: string; label: string; category: string; est_kg: number; completed: boolean }
export interface Garden { stage: number; name: string; points: number; next_at: number | null; progress: number; unlocked: string[] }
export interface Targets { day: string; rules: Record<string, number | string>; note: string; suggestions: Suggestion[]; selected: SelectedTarget[]; points: { total: number; today: number; streak_days: number; breakdown: string[] }; garden: Garden; stages: { points: number; name: string; unlock: string }[]; points_delta?: number }

export interface WhatIfBase { has_data: boolean; period?: string; trips?: { id: string; label: string; mode: string; factor_id: string; one_way_km: number; days_per_week: number; occupancy: number }[]; trips_from?: string; kwh?: number; lpg_kg?: number; waste_kg?: number; prices?: Record<string, { value: number; note: string }> }
export interface WhatIfResult { series: { period: string; baseline_kg: number; proposed_kg: number; baseline_low: number; baseline_high: number; proposed_low: number; proposed_high: number; rupees_saved: number }[]; baseline_kg: number; proposed_kg: number; saved_kg: number; saved_pct: number; rupees_saved: number; trips_from: string; assumptions: string[] }

export interface InputsResponse { months: { period: string; is_sample: boolean; inputs: PersonalInputs; total_kg: number; lines: { id: string; kg: number; formula: string; provenance: Provenance; quality: Quality; source: string; url: string }[] }[]; png: { period: string; scm: number; provenance: Provenance }[]; png_note: string }

export interface BusRoute { id: string; name: string; vehicle_type: "diesel" | "cng" | "electric"; vehicle_label: string; ownership: "owned" | "contracted"; buses: number; km_per_trip: number; trips_per_day: number; days_per_month: number; riders_per_trip: number; seats?: number | null; km_per_unit?: number | null; kwh_per_km?: number | null; logged_fuel_per_month?: number | null; schedule: string; provenance: Provenance }
export interface RouteResult { id: string; name: string; vehicle_type: string; vehicle_label: string; buses: number; vehicle_km: number; energy: number; energy_unit: string; energy_basis: string; kg: number; low: number; high: number; per_bus_kg: number | null; passenger_trips: number; per_passenger_trip_kg: number | null; per_passenger_km_kg: number | null; occupancy_pct: number | null; line: EmissionLine | null; schedule: string; notes: string[] }
export interface TransportResult { month_label: string; routes: RouteResult[]; commute_lines: EmissionLine[]; fleet_kg: number; commute_kg: number; total_kg: number; by_scope: Record<string, number> }
export interface TransportView { transport: { routes: BusRoute[]; commute: { headcount: number; working_days_per_month: number; modes: { label: string; factor_id: string; share: number; avg_one_way_km: number; occupancy?: number }[]; provenance: Provenance; note: string } | null }; result: TransportResult; can_edit: boolean; note: string }
