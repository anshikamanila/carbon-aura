"""One activity in, one emission line out. All arithmetic for a line happens here."""
from datetime import date
from typing import Iterable, Literal, Optional

from pydantic import BaseModel, Field

from app.engine.factors import Factor
from app.engine.lookup import factor_for
from app.engine.uncertainty import line_band

Provenance = Literal["measured", "entered", "assumed"]


class Activity(BaseModel):
    id: str
    kind: str                       # electricity / trip / fuel / waste / load
    label: str
    quantity: float = Field(ge=0)
    unit: str                       # must match the factor's denominator ("km" for any per-km factor)
    provenance: Provenance
    factor_id: str
    on_date: date
    occupancy: float = Field(default=1, gt=0)   # only used for per vehicle-km factors
    quantity_formula: str = ""      # how the quantity itself was built, e.g. "12 km × 2 × 5 days/wk × 4.33 wk/mo"


class FactorRef(BaseModel):
    id: str
    label: str
    value: float
    unit: str
    quality: str
    scope: int
    source_name: str
    source_url: str
    source_year: int
    notes: str
    period_note: str


class EmissionLine(BaseModel):
    activity_id: str
    kind: str
    category: str
    label: str
    kg: float
    low: float
    high: float
    band: float                     # fractional, e.g. 0.10 for ±10%
    abs_uncertainty: float
    formula: str
    scope: int
    provenance: Provenance
    factor: FactorRef
    flags: list[str]
    occupancy: Optional[float] = None


def fmt(x: float) -> str:
    """Human-friendly number for formula strings: up to 6 significant digits, no trailing zeros."""
    if x == int(x) and abs(x) < 1e12:
        return f"{int(x):,}"
    return f"{x:,.6g}" if abs(x) >= 1 else f"{x:.6g}"


def _split_unit(unit: str) -> tuple[str, str]:
    numerator, denominator = unit.split("/", 1)
    return numerator.strip(), denominator.strip()


def emission(activity: Activity, factors: Iterable[Factor]) -> EmissionLine:
    resolved = factor_for(factors, activity.factor_id, activity.on_date)
    f = resolved.factor
    numerator, denominator = _split_unit(f.unit)          # "kg CO2", "vehicle-km"
    per_vehicle = denominator == "vehicle-km"
    expected_unit = "km" if denominator.endswith("km") else denominator
    if activity.unit != expected_unit:
        raise ValueError(f"{activity.id}: unit {activity.unit!r} does not match factor {f.id} ({f.unit})")

    occupancy = activity.occupancy if per_vehicle else 1.0
    kg = activity.quantity * f.value / occupancy

    result_unit = numerator  # e.g. "kg CO2" or "kg CO2e"
    qty = f"{fmt(activity.quantity)} {activity.unit}"
    formula = f"{qty} × {fmt(f.value)} {f.unit}"
    if per_vehicle:
        formula += f" ÷ {fmt(occupancy)} occupant{'s' if occupancy != 1 else ''}"
    formula += f" = {fmt(round(kg, 6))} {result_unit}"
    if activity.quantity_formula:
        formula = f"{activity.quantity_formula} = {qty}; {formula}"

    band = line_band(activity.provenance, f.quality)
    abs_u = kg * band
    flags: list[str] = []
    if f.quality == "unverified":
        flags.append("unverified_factor")
    if activity.provenance == "assumed":
        flags.append("assumed_input")
    if resolved.is_fallback:
        flags.append("factor_fallback")

    return EmissionLine(
        activity_id=activity.id,
        kind=activity.kind,
        category=f.category if activity.kind != "trip" else "transport",
        label=activity.label,
        kg=kg,
        low=kg - abs_u,
        high=kg + abs_u,
        band=band,
        abs_uncertainty=abs_u,
        formula=formula,
        scope=f.scope,
        provenance=activity.provenance,
        factor=FactorRef(
            id=f.id, label=f.label, value=f.value, unit=f.unit, quality=f.quality, scope=f.scope,
            source_name=f.source_name, source_url=f.source_url, source_year=f.source_year,
            notes=f.notes, period_note=resolved.note,
        ),
        flags=flags,
        occupancy=occupancy if per_vehicle else None,
    )
