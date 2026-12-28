"""Personal mode: a student's monthly inputs -> activities -> footprint."""
from datetime import date
from typing import Iterable, Optional

from pydantic import BaseModel, Field

from app.engine.emission import Activity, EmissionLine, Provenance, emission, fmt
from app.engine.factors import Factor
from app.engine.uncertainty import combined_abs

# A calendar convention, not an emission number: 52 weeks / 12 months.
WEEKS_PER_MONTH = 52 / 12
GRID_SERIES = "grid_india"


class ElectricityInput(BaseModel):
    kwh: float = Field(ge=0)
    provenance: Provenance = "entered"
    bill_amount_inr: Optional[float] = Field(default=None, ge=0)  # stored for context; not used in CO2 maths
    green_tariff: bool = False   # green open-access / green tariff counts as zero (CEA v20 s6.2)
    source: str = ""             # where a measured reading came from, e.g. "email import (n8n)"; not used in CO2 maths


class TripInput(BaseModel):
    id: str
    label: str = ""
    mode: str                     # car / cab / two_wheeler / auto / bus / metro
    factor_id: str                # vehicle class, e.g. car_petrol_sedan_lt1600
    one_way_km: float = Field(ge=0)
    days_per_week: float = Field(ge=0, le=7)
    occupancy: float = Field(default=1, gt=0)
    round_trip: bool = True
    provenance: Provenance = "entered"


class FuelInput(BaseModel):
    id: str
    factor_id: str                # fuel_lpg / fuel_petrol / fuel_diesel / fuel_cng
    quantity: float = Field(ge=0)  # in the factor's unit (L or kg)
    provenance: Provenance = "entered"


class WasteInput(BaseModel):
    kg: float = Field(ge=0)
    factor_id: str = "waste_household_landfill"
    provenance: Provenance = "assumed"


class PersonalInputs(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")   # YYYY-MM
    electricity: Optional[ElectricityInput] = None
    trips: list[TripInput] = []
    fuels: list[FuelInput] = []
    waste: Optional[WasteInput] = None


class CategoryShare(BaseModel):
    category: str
    kg: float
    share: float


class Summary(BaseModel):
    total_kg: float
    low: float
    high: float
    by_category: list[CategoryShare]
    biggest_source: Optional[CategoryShare]
    top_contributors: list[str]           # activity ids, largest first (max 3)
    provenance_share: dict[str, float]    # measured / entered / assumed share of total kg
    line_ids: list[str]


class Footprint(BaseModel):
    period: str
    unit: str = "kg CO2e per month"
    lines: list[EmissionLine]
    all: Summary                  # every line, including unverified factors
    verified_only: Summary        # unverified-factor lines left out
    unverified_kg: float


def _period_date(period: str) -> date:
    y, m = (int(p) for p in period.split("-"))
    return date(y, m, 15)   # mid-month, so the financial-year lookup is unambiguous


def _fuel_unit(factor_id: str, factors: list[Factor]) -> str:
    f = next(f for f in factors if f.id == factor_id)
    return f.unit.split("/", 1)[1].strip()


def to_activities(inputs: PersonalInputs, factors: Iterable[Factor]) -> list[Activity]:
    factors = list(factors)
    on = _period_date(inputs.period)
    acts: list[Activity] = []

    if inputs.electricity is not None:
        e = inputs.electricity
        acts.append(Activity(
            id="electricity", kind="electricity",
            label="Electricity (green tariff)" if e.green_tariff else "Electricity",
            quantity=e.kwh, unit="kWh", provenance=e.provenance,
            factor_id="grid_green_tariff" if e.green_tariff else GRID_SERIES, on_date=on,
        ))

    for t in inputs.trips:
        legs = 2 if t.round_trip else 1
        km = t.one_way_km * legs * t.days_per_week * WEEKS_PER_MONTH
        qf = (f"{fmt(t.one_way_km)} km × {legs} {'(there and back)' if legs == 2 else '(one way)'}"
              f" × {fmt(t.days_per_week)} days/wk × (52 ÷ 12) wk/mo")
        acts.append(Activity(
            id=t.id, kind="trip", label=t.label or t.mode, quantity=round(km, 3), unit="km",
            provenance=t.provenance, factor_id=t.factor_id, on_date=on, occupancy=t.occupancy,
            quantity_formula=qf,
        ))

    for fu in inputs.fuels:
        acts.append(Activity(
            id=fu.id, kind="fuel", label=next(f.label for f in factors if f.id == fu.factor_id),
            quantity=fu.quantity, unit=_fuel_unit(fu.factor_id, factors), provenance=fu.provenance,
            factor_id=fu.factor_id, on_date=on,
        ))

    if inputs.waste is not None:
        w = inputs.waste
        acts.append(Activity(
            id="waste", kind="waste", label="Household waste", quantity=w.kg, unit="kg",
            provenance=w.provenance, factor_id=w.factor_id, on_date=on,
        ))
    return acts


def summarise(lines: list[EmissionLine]) -> Summary:
    total = sum(l.kg for l in lines)
    spread = combined_abs(l.abs_uncertainty for l in lines)
    cats: dict[str, float] = {}
    for l in lines:
        cats[l.category] = cats.get(l.category, 0.0) + l.kg
    by_cat = sorted(
        (CategoryShare(category=c, kg=kg, share=(kg / total if total else 0.0)) for c, kg in cats.items()),
        key=lambda c: c.kg, reverse=True,
    )
    prov = {p: 0.0 for p in ("measured", "entered", "assumed")}
    for l in lines:
        prov[l.provenance] += l.kg
    return Summary(
        total_kg=total,
        low=max(total - spread, 0.0),
        high=total + spread,
        by_category=by_cat,
        biggest_source=by_cat[0] if by_cat and total > 0 else None,
        top_contributors=[l.activity_id for l in sorted(lines, key=lambda l: l.kg, reverse=True)[:3] if l.kg > 0],
        provenance_share={p: (kg / total if total else 0.0) for p, kg in prov.items()},
        line_ids=[l.activity_id for l in lines],
    )


def personal_footprint(inputs: PersonalInputs, factors: Iterable[Factor]) -> Footprint:
    factors = list(factors)
    lines = [emission(a, factors) for a in to_activities(inputs, factors)]
    verified = [l for l in lines if "unverified_factor" not in l.flags]
    return Footprint(
        period=inputs.period,
        lines=lines,
        all=summarise(lines),
        verified_only=summarise(verified),
        unverified_kg=sum(l.kg for l in lines if "unverified_factor" in l.flags),
    )
