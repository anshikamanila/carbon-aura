"""Scenarios: apply changes to a COPY of the inputs, then recompute everything.

Savings are never added up action by action. Two actions that touch the same thing
(e.g. 'switch cab to metro' and 'share cabs') are applied together and the engine
recomputes, so the combined saving is honest.
"""
from typing import Iterable

from pydantic import BaseModel

from app.engine.factors import Factor
from app.engine.personal import PersonalInputs, personal_footprint


class Change(BaseModel):
    type: str
    params: dict = {}


def _apply_one(inp: PersonalInputs, c: Change) -> PersonalInputs:
    p = c.params
    if c.type == "scale_electricity" and inp.electricity:
        inp.electricity.kwh *= (1 - p["fraction"])
    elif c.type == "replace_mode":
        for t in inp.trips:
            if t.mode in p["from_modes"]:
                t.mode, t.factor_id, t.occupancy = p["to_mode"], p["to_factor_id"], 1
    elif c.type == "add_occupancy":
        for t in inp.trips:
            if t.mode in p["modes"]:
                t.occupancy += p["add"]
    elif c.type == "drop_mode_upto_km":
        # e.g. cycle instead of riding: the trip no longer burns fuel, so it leaves the footprint.
        inp.trips = [t for t in inp.trips if not (t.mode in p["modes"] and t.one_way_km <= p["max_km"])]
    elif c.type == "scale_fuel":
        for f in inp.fuels:
            if f.factor_id == p["factor_id"]:
                f.quantity *= (1 - p["fraction"])
    elif c.type == "set_trip":
        # What-if simulator: change one trip's distance, mode, sharing or days (only the keys given).
        for t in inp.trips:
            if t.id == p["trip_id"]:
                for k in ("mode", "factor_id", "one_way_km", "occupancy", "days_per_week"):
                    if k in p:
                        setattr(t, k, p[k])
        inp.trips = [t for t in inp.trips if not (t.id == p["trip_id"] and p.get("mode") in ("walk", "cycle"))]
    elif c.type == "scale_waste" and inp.waste:
        inp.waste.kg *= (1 - p["fraction"])
    elif c.type not in {"scale_electricity", "scale_waste"}:
        raise ValueError(f"unknown change type: {c.type}")
    return inp


def apply_scenario(baseline: PersonalInputs, changes: list[Change]) -> PersonalInputs:
    scen = baseline.model_copy(deep=True)
    for c in changes:
        scen = _apply_one(scen, c)
    return scen


class Comparison(BaseModel):
    baseline_kg: float
    scenario_kg: float
    saved_kg: float
    saved_pct: float
    by_category: dict[str, float]   # kg saved per category (monthly)


def compare(baseline: PersonalInputs, scenario: PersonalInputs, factors: Iterable[Factor]) -> Comparison:
    factors = list(factors)
    b, s = personal_footprint(baseline, factors).all, personal_footprint(scenario, factors).all
    cats = {c.category: c.kg for c in b.by_category}
    for c in s.by_category:
        cats[c.category] = cats.get(c.category, 0.0) - c.kg
    saved = b.total_kg - s.total_kg
    return Comparison(baseline_kg=b.total_kg, scenario_kg=s.total_kg, saved_kg=saved,
                      saved_pct=saved / b.total_kg if b.total_kg else 0.0, by_category=cats)
