"""Rank reduction actions by CO2, rupees and effort. Each action is a scenario transform."""
from typing import Iterable, Literal, Optional

from pydantic import BaseModel

from app.engine.factors import Factor
from app.engine.personal import PersonalInputs
from app.engine.scenario import Change, apply_scenario, compare

Effort = Literal["Easy", "Medium", "Hard"]


class Assumption(BaseModel):
    name: str
    value: float
    unit: str
    quality: str = "unverified"
    note: str = ""


class Action(BaseModel):
    id: str
    label: str
    description: str
    effort: Effort
    capex_inr: float = 0          # one-off cost; 0 for no-capex actions
    lifetime_years: float = 1
    changes: list[Change]
    assumptions: list[Assumption] = []


class Prices(BaseModel):
    tariff_inr_per_kwh: float
    lpg_inr_per_kg: float


class RankedAction(BaseModel):
    id: str
    label: str
    description: str
    effort: Effort
    co2_saved_kg_year: float
    rupees_saved_year: Optional[float]   # None when we have no price for what is saved (e.g. fares)
    capex_inr: float
    annualised_cost_inr: float
    payback_years: Optional[float]
    inr_per_tonne: Optional[float]       # negative = saves money
    assumptions: list[Assumption]
    formula: str


def _lpg_kg(inp: PersonalInputs) -> float:
    return sum(f.quantity for f in inp.fuels if f.factor_id == "fuel_lpg")


def _kwh(inp: PersonalInputs) -> float:
    return inp.electricity.kwh if inp.electricity and not inp.electricity.green_tariff else 0.0


def evaluate(baseline: PersonalInputs, actions: list[Action], prices: Prices, factors: Iterable[Factor]) -> dict:
    """Apply several actions TOGETHER and recompute (used for 'combined' and by the ranker)."""
    factors = list(factors)
    scen = apply_scenario(baseline, [c for a in actions for c in a.changes])
    cmp = compare(baseline, scen, factors)
    kwh_saved = (_kwh(baseline) - _kwh(scen)) * 12
    lpg_saved = (_lpg_kg(baseline) - _lpg_kg(scen)) * 12
    has_price = kwh_saved > 0 or lpg_saved > 0
    rupees = kwh_saved * prices.tariff_inr_per_kwh + lpg_saved * prices.lpg_inr_per_kg if has_price else None
    return {"co2_kg_year": cmp.saved_kg * 12, "rupees_year": rupees, "kwh_year": kwh_saved, "lpg_kg_year": lpg_saved}


def rank_actions(baseline: PersonalInputs, library: list[Action], prices: Prices,
                 factors: Iterable[Factor]) -> list[RankedAction]:
    """Baseline is one month; annual figures are that month × 12 (stated in each formula)."""
    factors = list(factors)
    out = []
    for a in library:
        r = evaluate(baseline, [a], prices, factors)
        co2 = r["co2_kg_year"]
        if co2 <= 1e-9:
            continue   # does not apply to this person (e.g. no cab trips to switch)
        annual_cost = a.capex_inr / a.lifetime_years if a.capex_inr else 0.0
        rupees = r["rupees_year"]
        tonnes = co2 / 1000
        inr_t = (annual_cost - (rupees or 0.0)) / tonnes
        payback = (a.capex_inr / rupees) if a.capex_inr and rupees and rupees > 0 else (0.0 if not a.capex_inr else None)
        parts = [f"CO2 saved = (this month − this month with the action) × 12 = {co2:,.1f} kg/yr"]
        if r["kwh_year"]:
            parts.append(f"₹ = {r['kwh_year']:,.0f} kWh × ₹{prices.tariff_inr_per_kwh}/kWh")
        if r["lpg_kg_year"]:
            parts.append(f"₹ = {r['lpg_kg_year']:,.1f} kg LPG × ₹{prices.lpg_inr_per_kg}/kg")
        parts.append(f"₹/tonne = (₹{annual_cost:,.0f} annualised cost − ₹{(rupees or 0):,.0f} saved) ÷ {tonnes:.3f} t = ₹{inr_t:,.0f}")
        out.append(RankedAction(
            id=a.id, label=a.label, description=a.description, effort=a.effort,
            co2_saved_kg_year=co2, rupees_saved_year=rupees, capex_inr=a.capex_inr,
            annualised_cost_inr=annual_cost, payback_years=payback, inr_per_tonne=inr_t,
            assumptions=a.assumptions, formula="; ".join(parts),
        ))
    return sorted(out, key=lambda x: x.co2_saved_kg_year, reverse=True)
