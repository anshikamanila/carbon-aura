"""Campus actions and the reduction target planner.

Each action is a set of campus changes. The planner sorts actions by ₹ per tonne avoided (cheapest first),
adds them one at a time, and RECOMPUTES the combined effect after each step.
"""
from typing import Iterable, Optional

from pydantic import BaseModel

from app.engine.actions import Assumption, Effort
from app.engine.campus import Appliance, Campus, CampusChange, compare_campus
from app.engine.factors import Factor


class CampusAction(BaseModel):
    id: str
    label: str
    description: str
    effort: Effort
    capex_inr: float = 0
    lifetime_years: float = 1
    changes: list[CampusChange]
    assumptions: list[Assumption] = []


class CampusActionResult(BaseModel):
    id: str
    label: str
    effort: Effort
    co2_saved_kg_year: float
    kwh_saved_year: float
    rupees_saved_year: float
    capex_inr: float
    inr_per_tonne: float
    payback_years: Optional[float]


class PlanStep(BaseModel):
    action_id: str
    label: str
    inr_per_tonne: float
    combined_saved_kg: float     # all chosen actions so far, recomputed together
    combined_pct: float


class PlanResult(BaseModel):
    target_pct: float
    baseline_kg: float
    reachable: bool
    achieved_kg: float
    achieved_pct: float
    steps: list[PlanStep]
    actions: list[CampusActionResult]   # every action alone, sorted by ₹ per tonne
    message: str


def evaluate_campus_actions(campus: Campus, library: list[CampusAction], tariff: float,
                            catalog: dict[str, Appliance], factors: Iterable[Factor]) -> list[CampusActionResult]:
    factors = list(factors)
    out = []
    for a in library:
        cmp = compare_campus(campus, a.changes, catalog, factors)
        if cmp.saved_kg <= 1e-9:
            continue
        kwh = cmp.baseline_kwh - cmp.scenario_kwh
        rupees = kwh * tariff
        annual_cost = a.capex_inr / a.lifetime_years if a.capex_inr else 0.0
        out.append(CampusActionResult(
            id=a.id, label=a.label, effort=a.effort, co2_saved_kg_year=cmp.saved_kg, kwh_saved_year=kwh,
            rupees_saved_year=rupees, capex_inr=a.capex_inr,
            inr_per_tonne=(annual_cost - rupees) / (cmp.saved_kg / 1000),
            payback_years=(a.capex_inr / rupees if a.capex_inr and rupees > 0 else (0.0 if not a.capex_inr else None)),
        ))
    return sorted(out, key=lambda r: (r.inr_per_tonne, -r.co2_saved_kg_year))   # ties: bigger saving first


def plan_target(campus: Campus, target_pct: float, library: list[CampusAction], tariff: float,
                catalog: dict[str, Appliance], factors: Iterable[Factor]) -> PlanResult:
    factors = list(factors)
    ranked = evaluate_campus_actions(campus, library, tariff, catalog, factors)
    by_id = {a.id: a for a in library}
    chosen: list[CampusAction] = []
    steps: list[PlanStep] = []
    baseline_kg = compare_campus(campus, [], catalog, factors).baseline_kg
    achieved_kg = 0.0
    for r in ranked:
        if baseline_kg and achieved_kg / baseline_kg >= target_pct:
            break
        trial = chosen + [by_id[r.id]]
        cmp = compare_campus(campus, [c for a in trial for c in a.changes], catalog, factors)
        if cmp.saved_kg - achieved_kg <= 1e-9:
            continue   # adds nothing on top of what is already chosen (overlap)
        chosen, achieved_kg = trial, cmp.saved_kg
        steps.append(PlanStep(action_id=r.id, label=r.label, inr_per_tonne=r.inr_per_tonne,
                              combined_saved_kg=achieved_kg, combined_pct=achieved_kg / baseline_kg))
    pct = achieved_kg / baseline_kg if baseline_kg else 0.0
    reachable = pct >= target_pct
    msg = (f"Target of {target_pct:.0%} reached with {len(steps)} action(s): {pct:.1%} lower."
           if reachable else
           f"Target of {target_pct:.0%} is NOT reachable with the current action list. "
           f"Using every useful action gives {pct:.1%} lower.")
    return PlanResult(target_pct=target_pct, baseline_kg=baseline_kg, reachable=reachable, achieved_kg=achieved_kg,
                      achieved_pct=pct, steps=steps, actions=ranked, message=msg)
