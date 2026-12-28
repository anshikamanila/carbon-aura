"""Organization mode: Organization → Facilities, on top of the existing engine.

Every line is built with the same Activity → emission() path as personal and campus mode.
A facility linked to a campus reuses campus_predict (pro-rated by months ÷ 12 when the period is not a year).

Boundary (indicative; not a complete GHG Protocol inventory; not BRSR-ready):
  scope 1 = fuel burned on site and in company vehicles, scope 2 = purchased electricity (location-based, CEA),
  scope 3 = employee commuting, business ground travel, waste only.
"""
from datetime import date
from typing import Iterable, Literal, Optional

from pydantic import BaseModel, Field

from app.engine.campus import CampusPrediction
from app.engine.emission import Activity, EmissionLine, Provenance, emission, fmt
from app.engine.factors import Factor
from app.engine.personal import Summary, summarise

BOUNDARY_CAVEAT = ("Indicative; not a complete GHG Protocol inventory; not BRSR-ready. Covers scope 1 (on-site fuel, company "
                   "vehicles), scope 2 (purchased electricity, location-based, CEA grid factor) and a limited scope 3 "
                   "(employee commuting, business ground travel, waste). Flights, trains and hotels are not included.")


class Quantity(BaseModel):
    factor_id: str
    quantity: float = Field(ge=0)        # in the factor's unit (L, kg, or km)
    label: str = ""
    occupancy: float = Field(default=1, gt=0)
    provenance: Provenance = "measured"


class FacilityMonth(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    electricity_kwh: Optional[float] = Field(default=None, ge=0)
    electricity_provenance: Provenance = "measured"
    site_fuel: list[Quantity] = []          # generator diesel, canteen LPG …            → scope 1
    vehicle_fuel: list[Quantity] = []       # company vehicles, fuel log (L or kg)        → scope 1
    vehicle_km: list[Quantity] = []         # company vehicles, km by vehicle class        → scope 1 (owned)
    business_travel: list[Quantity] = []    # ground travel by mode, km                    → scope 3
    waste_kg: Optional[float] = Field(default=None, ge=0)
    waste_provenance: Provenance = "measured"


class CommuteMode(BaseModel):
    label: str
    factor_id: str
    share: float = Field(ge=0, le=1)
    avg_one_way_km: float = Field(ge=0)
    occupancy: float = Field(default=1, gt=0)


class Commute(BaseModel):
    """headcount × mode share × average one-way km × 2 × working days per month."""
    headcount: int = Field(ge=0)
    working_days_per_month: float = Field(ge=0, le=31)
    modes: list[CommuteMode]
    provenance: Provenance = "assumed"      # 'assumed' unless the user entered survey data
    note: str = ""


class Facility(BaseModel):
    id: str
    name: str
    city: str
    type: Literal["office", "warehouse", "campus", "other"]
    campus_id: Optional[str] = None         # link to an existing campus (drill down to rooms)
    commute: Optional[Commute] = None
    months: list[FacilityMonth] = []


class Period(BaseModel):
    start: str = Field(pattern=r"^\d{4}-\d{2}$")
    end: str = Field(pattern=r"^\d{4}-\d{2}$")
    label: str = ""

    def months(self) -> list[str]:
        y, m = (int(x) for x in self.start.split("-"))
        out = []
        while f"{y:04d}-{m:02d}" <= self.end:
            out.append(f"{y:04d}-{m:02d}")
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
        return out


class Target(BaseModel):
    baseline: Period
    current: Period
    target_pct: float = Field(gt=0, le=1)


class Organization(BaseModel):
    name: str
    facilities: list[Facility]
    target: Optional[Target] = None


class FacilityTotal(BaseModel):
    id: str
    name: str
    city: str
    type: str
    campus_id: Optional[str]
    kg: float
    low: float
    high: float
    by_scope: dict[int, float]
    by_category: dict[str, float]
    lines: int


class Contributor(BaseModel):
    facility_id: str
    label: str
    category: str
    scope: int
    kg: float


class OrgLine(BaseModel):
    facility_id: str
    period: str
    line: EmissionLine


class OrgFootprint(BaseModel):
    period: Period
    months: int
    summary: Summary
    by_facility: list[FacilityTotal]
    by_scope: dict[int, float]
    top_contributors: list[Contributor]
    lines: list[OrgLine]
    caveat: str = BOUNDARY_CAVEAT


def _mid(period: str) -> date:
    y, m = (int(x) for x in period.split("-"))
    return date(y, m, 15)


def _unit(factor_id: str, factors: list[Factor]) -> str:
    u = next(f for f in factors if f.id == factor_id).unit.split("/", 1)[1].strip()
    return "km" if u.endswith("km") else u


def facility_lines(fac: Facility, period: Period, factors: list[Factor],
                   campus_predictions: dict[str, CampusPrediction]) -> list[OrgLine]:
    months = period.months()
    out: list[OrgLine] = []

    def add(p: str, act: Activity, category: str, scope_override: Optional[int] = None, flag: str = ""):
        line = emission(act, factors)
        upd: dict = {"category": category}
        if scope_override:
            upd["scope"] = scope_override
        if flag:
            upd["flags"] = line.flags + [flag]
        out.append(OrgLine(facility_id=fac.id, period=p, line=line.model_copy(update=upd)))

    if fac.campus_id:
        pred = campus_predictions[fac.campus_id]
        share = len(months) / 12
        for l in [ld.line for r in pred.rooms for ld in r.loads] + pred.site_lines:
            scaled = l if share == 1 else l.model_copy(update={
                "kg": l.kg * share, "low": l.low * share, "high": l.high * share, "abs_uncertainty": l.abs_uncertainty * share,
                "formula": f"({l.formula}) × {len(months)}/12 months"})
            cat = "electricity" if scaled.scope == 2 else "fuel"
            out.append(OrgLine(facility_id=fac.id, period=f"{period.start}..{period.end}",
                               line=scaled.model_copy(update={"category": cat, "label": f"{fac.name}: {scaled.label}"})))

    by_month = {m.period: m for m in fac.months}
    for p in months:
        m = by_month.get(p)
        on = _mid(p)
        if m:
            if m.electricity_kwh is not None:
                add(p, Activity(id=f"{fac.id}:{p}:elec", kind="electricity", label=f"{fac.name}: electricity",
                                quantity=m.electricity_kwh, unit="kWh", provenance=m.electricity_provenance,
                                factor_id="grid_india", on_date=on), "electricity")
            for i, q in enumerate(m.site_fuel):
                add(p, Activity(id=f"{fac.id}:{p}:site{i}", kind="fuel", label=f"{fac.name}: {q.label or q.factor_id}",
                                quantity=q.quantity, unit=_unit(q.factor_id, factors), provenance=q.provenance,
                                factor_id=q.factor_id, on_date=on), "fuel")
            for i, q in enumerate(m.vehicle_fuel):
                add(p, Activity(id=f"{fac.id}:{p}:vf{i}", kind="fuel", label=f"{fac.name}: {q.label or 'company vehicles (fuel)'}",
                                quantity=q.quantity, unit=_unit(q.factor_id, factors), provenance=q.provenance,
                                factor_id=q.factor_id, on_date=on), "company_vehicles", scope_override=1)
            for i, q in enumerate(m.vehicle_km):
                # Per-km factors are tagged scope 3 for commuting; a vehicle the organisation runs is scope 1.
                add(p, Activity(id=f"{fac.id}:{p}:vk{i}", kind="trip", label=f"{fac.name}: {q.label or 'company vehicles (km)'}",
                                quantity=q.quantity, unit="km", provenance=q.provenance, factor_id=q.factor_id,
                                on_date=on, occupancy=1), "company_vehicles", scope_override=1, flag="owned_vehicle_scope1")
            for i, q in enumerate(m.business_travel):
                add(p, Activity(id=f"{fac.id}:{p}:bt{i}", kind="trip", label=f"{fac.name}: {q.label or 'business travel'}",
                                quantity=q.quantity, unit="km", provenance=q.provenance, factor_id=q.factor_id,
                                on_date=on, occupancy=q.occupancy), "business_travel", scope_override=3)
            if m.waste_kg is not None:
                add(p, Activity(id=f"{fac.id}:{p}:waste", kind="waste", label=f"{fac.name}: waste to landfill",
                                quantity=m.waste_kg, unit="kg", provenance=m.waste_provenance,
                                factor_id="waste_household_landfill", on_date=on), "waste")
        if fac.commute and fac.commute.headcount:
            c = fac.commute
            for j, md in enumerate(c.modes):
                people = c.headcount * md.share
                km = people * md.avg_one_way_km * 2 * c.working_days_per_month
                if km <= 0:
                    continue
                qf = (f"{fmt(c.headcount)} staff × {fmt(md.share)} share × {fmt(md.avg_one_way_km)} km × 2 (there and back)"
                      f" × {fmt(c.working_days_per_month)} working days")
                add(p, Activity(id=f"{fac.id}:{p}:commute{j}", kind="trip", label=f"{fac.name}: commuting by {md.label}",
                                quantity=round(km, 3), unit="km", provenance=c.provenance, factor_id=md.factor_id,
                                on_date=on, occupancy=md.occupancy, quantity_formula=qf), "commuting", scope_override=3)
    return out


def _facility_total(fac: Facility, lines: list[OrgLine]) -> FacilityTotal:
    s = summarise([l.line for l in lines])
    scopes: dict[int, float] = {}
    for l in lines:
        scopes[l.line.scope] = scopes.get(l.line.scope, 0.0) + l.line.kg
    return FacilityTotal(id=fac.id, name=fac.name, city=fac.city, type=fac.type, campus_id=fac.campus_id,
                         kg=s.total_kg, low=s.low, high=s.high, by_scope=scopes,
                         by_category={c.category: c.kg for c in s.by_category}, lines=len(lines))


def org_footprint(org: Organization, period: Period, factors: Iterable[Factor],
                  campus_predictions: dict[str, CampusPrediction]) -> OrgFootprint:
    factors = list(factors)
    all_lines: list[OrgLine] = []
    totals = []
    for fac in org.facilities:
        fl = facility_lines(fac, period, factors, campus_predictions)
        all_lines += fl
        totals.append(_facility_total(fac, fl))
    s = summarise([l.line for l in all_lines])
    scopes: dict[int, float] = {}
    contrib: dict[tuple, Contributor] = {}
    for l in all_lines:
        scopes[l.line.scope] = scopes.get(l.line.scope, 0.0) + l.line.kg
        # Group the monthly lines of one activity so 'top contributors' names activities, not months.
        key = (l.facility_id, l.line.label.split(" (")[0], l.line.category, l.line.scope)
        c = contrib.get(key) or Contributor(facility_id=key[0], label=key[1], category=key[2], scope=key[3], kg=0)
        c.kg += l.line.kg
        contrib[key] = c
    return OrgFootprint(period=period, months=len(period.months()), summary=s,
                        by_facility=sorted(totals, key=lambda t: t.kg, reverse=True), by_scope=scopes,
                        top_contributors=sorted(contrib.values(), key=lambda c: c.kg, reverse=True)[:6], lines=all_lines)


class PeriodComparison(BaseModel):
    a: Period
    b: Period
    a_kg: float
    b_kg: float
    change_kg: float
    change_pct: float
    by_facility: list[dict]
    by_scope: dict[int, dict]


def compare_periods(org: Organization, a: Period, b: Period, factors: Iterable[Factor],
                    campus_predictions: dict[str, CampusPrediction]) -> PeriodComparison:
    factors = list(factors)
    fa, fb = (org_footprint(org, p, factors, campus_predictions) for p in (a, b))
    bfa = {t.id: t for t in fa.by_facility}
    rows = [{"id": t.id, "name": t.name, "a_kg": bfa[t.id].kg, "b_kg": t.kg, "change_kg": t.kg - bfa[t.id].kg}
            for t in fb.by_facility]
    scopes = {s: {"a_kg": fa.by_scope.get(s, 0.0), "b_kg": fb.by_scope.get(s, 0.0)} for s in (1, 2, 3)}
    ch = fb.summary.total_kg - fa.summary.total_kg
    return PeriodComparison(a=a, b=b, a_kg=fa.summary.total_kg, b_kg=fb.summary.total_kg, change_kg=ch,
                            change_pct=ch / fa.summary.total_kg if fa.summary.total_kg else 0.0,
                            by_facility=rows, by_scope=scopes)


NO_CHANGE_TOLERANCE = 0.001   # changes smaller than 0.1% are reported as "no change" (a display default)


class TargetProgress(BaseModel):
    baseline_kg: float
    current_kg: float
    target_pct: float
    target_kg: float              # the level to get down to
    reduction_pct: float          # positive = lower than baseline
    progress_pct: float           # share of the target achieved (can be negative or above 1)
    status: Literal["reduction", "no change", "increase"]
    on_track: bool
    message: str


def track_target(baseline_kg: float, current_kg: float, target_pct: float) -> TargetProgress:
    red = (baseline_kg - current_kg) / baseline_kg if baseline_kg else 0.0
    status = "no change" if abs(red) < NO_CHANGE_TOLERANCE else ("reduction" if red > 0 else "increase")
    progress = red / target_pct if target_pct else 0.0
    msg = {
        "reduction": f"{red:.1%} lower than the baseline: {progress:.0%} of the {target_pct:.0%} target.",
        "no change": f"No change from the baseline; 0% of the {target_pct:.0%} target.",
        "increase": f"{-red:.1%} HIGHER than the baseline; the target is moving away.",
    }[status]
    return TargetProgress(baseline_kg=baseline_kg, current_kg=current_kg, target_pct=target_pct,
                          target_kg=baseline_kg * (1 - target_pct), reduction_pct=red, progress_pct=progress,
                          status=status, on_track=red >= target_pct, message=msg)


def facility_average_inputs(fac: Facility, period: Period):
    """A facility's average month as PersonalInputs, so the existing rank_actions can rank office actions.

    Only electricity, on-site/vehicle fuel and waste are carried over (the parts office actions change).
    """
    from app.engine.personal import ElectricityInput, FuelInput, PersonalInputs, WasteInput
    months = [m for m in fac.months if period.start <= m.period <= period.end]
    n = len(months) or 1
    kwh = sum(m.electricity_kwh or 0 for m in months) / n
    fuels: dict[str, float] = {}
    for m in months:
        for q in m.site_fuel + m.vehicle_fuel:
            fuels[q.factor_id] = fuels.get(q.factor_id, 0.0) + q.quantity / n
    waste = sum(m.waste_kg or 0 for m in months) / n
    return PersonalInputs(
        period=max((m.period for m in months), default=period.end),
        electricity=ElectricityInput(kwh=kwh, provenance="measured") if kwh else None,
        fuels=[FuelInput(id=fid, factor_id=fid, quantity=q, provenance="measured") for fid, q in fuels.items()],
        waste=WasteInput(kg=waste, provenance="measured") if waste else None,
    )
