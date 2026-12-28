"""Trip what-if: the same journey by different modes, per trip / day / month / year."""
from datetime import date
from typing import Iterable

from pydantic import BaseModel

from app.engine.emission import Activity, EmissionLine, emission
from app.engine.factors import Factor
from app.engine.personal import WEEKS_PER_MONTH


class TripModeResult(BaseModel):
    factor_id: str
    label: str
    per_trip: float      # one way
    per_day: float       # there and back
    per_month: float
    per_year: float
    line: EmissionLine   # the one-way line, with its formula and source


def trip_compare(distance_km: float, modes: list[str], occupancy: float, days_per_week: float,
                 factors: Iterable[Factor], on_date: date) -> list[TripModeResult]:
    """Occupancy applies to per vehicle-km modes only (cab, auto, car, two-wheeler); bus and metro are per passenger."""
    factors = list(factors)
    out = []
    for fid in modes:
        line = emission(Activity(id=fid, kind="trip", label=fid, quantity=distance_km, unit="km",
                                 provenance="entered", factor_id=fid, on_date=on_date, occupancy=occupancy), factors)
        per_day = line.kg * 2
        out.append(TripModeResult(
            factor_id=fid, label=line.factor.label, per_trip=line.kg, per_day=per_day,
            per_month=per_day * days_per_week * WEEKS_PER_MONTH, per_year=per_day * days_per_week * 52, line=line,
        ))
    return sorted(out, key=lambda r: r.per_trip)
