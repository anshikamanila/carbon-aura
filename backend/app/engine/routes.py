"""Common routes: recurring journeys (e.g. Home → University) expanded into the days they happen.

A route has outbound legs and return legs (each leg a mode, a vehicle class and km). Its schedule is weekdays
plus a frequency; holidays and cancelled-class days are exceptions. For each day a journey is:
  expected   - scheduled, not confirmed yet (provenance 'assumed', ±30%)
  confirmed  - the user said it happened as planned ('entered')
  corrected  - it happened with different legs ('entered', the corrected legs are used)
  not_taken  - the user said it did not happen (no emissions; the avoided amount is NOT presented as verified)
  exception  - a holiday or cancelled-class day (no journey)
Walking and cycling legs burn no fuel and add zero.
No GPS: everything comes from the schedule and the user's own corrections.
"""
from datetime import date, timedelta
from typing import Iterable, Literal, Optional

from pydantic import BaseModel, Field

from app.engine.emission import Activity, EmissionLine, emission, fmt
from app.engine.factors import Factor
from app.engine.personal import TripInput

ZERO_MODES = {"walk", "cycle"}
Status = Literal["expected", "confirmed", "corrected", "not_taken", "exception"]


class Leg(BaseModel):
    mode: str                                  # walk / cycle / two_wheeler / car / cab / auto / bus / metro
    factor_id: Optional[str] = None            # vehicle class; not needed for walk / cycle
    km: float = Field(ge=0)
    occupancy: float = Field(default=1, gt=0)  # people sharing (per vehicle-km factors only)


class Route(BaseModel):
    id: str
    name: str                                  # e.g. "Home → University"
    origin: str = ""
    destination: str = ""
    outbound: list[Leg]
    return_legs: Optional[list[Leg]] = None    # None = the outbound legs in reverse
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])   # 0 = Monday
    frequency: Literal["weekly", "alternate_weeks"] = "weekly"
    starts: Optional[date] = None
    exceptions: list[date] = []                # cancelled classes etc. for this route only


class Place(BaseModel):
    """A saved place (Home, College, Hostel…) with the address the user picked, so routes don't guess from a word."""
    label: str = Field(min_length=1, max_length=40)
    address: str = Field(default="", max_length=300)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lon: Optional[float] = Field(default=None, ge=-180, le=180)


class RouteBook(BaseModel):
    routes: list[Route] = []
    holidays: list[date] = []                  # no route runs on these days
    places: list[Place] = []                   # the user's own addresses for Home, College, Hostel…


class LogEntry(BaseModel):
    day: date
    route_id: str
    status: Literal["confirmed", "corrected", "not_taken"]
    legs: Optional[list[Leg]] = None           # for 'corrected': the legs actually used (each direction)


class LegResult(BaseModel):
    direction: Literal["outbound", "return"]
    leg: Leg
    kg: float
    line: Optional[EmissionLine] = None        # None for walk / cycle


class Journey(BaseModel):
    route_id: str
    name: str
    day: date
    status: Status
    kg: float
    legs: list[LegResult]


def _runs_on(r: Route, day: date) -> bool:
    if day.weekday() not in r.weekdays or (r.starts and day < r.starts):
        return False
    if r.frequency == "alternate_weeks":
        anchor = r.starts or date(2024, 1, 1)
        if ((day - anchor).days // 7) % 2:
            return False
    return True


def _leg_lines(r: Route, legs_out: list[Leg], legs_back: list[Leg], day: date, provenance: str,
               factors: list[Factor]) -> list[LegResult]:
    out: list[LegResult] = []
    for direction, legs in (("outbound", legs_out), ("return", legs_back)):
        for i, leg in enumerate(legs):
            if leg.mode in ZERO_MODES or not leg.factor_id or leg.km == 0:
                out.append(LegResult(direction=direction, leg=leg, kg=0.0))
                continue
            line = emission(Activity(
                id=f"{r.id}:{day.isoformat()}:{direction}:{i}", kind="trip", label=f"{r.name} ({direction}, {leg.mode})",
                quantity=leg.km, unit="km", provenance=provenance, factor_id=leg.factor_id, on_date=day,
                occupancy=leg.occupancy, quantity_formula=f"{fmt(leg.km)} km {direction} on {day.isoformat()}"), factors)
            out.append(LegResult(direction=direction, leg=leg, kg=line.kg, line=line))
    return out


def journeys_on(book: RouteBook, day: date, log: Iterable[LogEntry], factors: Iterable[Factor]) -> list[Journey]:
    factors = list(factors)
    entries = {(e.route_id, e.day): e for e in log}
    out: list[Journey] = []
    for r in book.routes:
        if not _runs_on(r, day):
            continue
        back = r.return_legs if r.return_legs is not None else list(reversed(r.outbound))
        e = entries.get((r.id, day))
        if day in book.holidays or day in r.exceptions:
            out.append(Journey(route_id=r.id, name=r.name, day=day, status="exception", kg=0.0, legs=[]))
            continue
        if e and e.status == "not_taken":
            out.append(Journey(route_id=r.id, name=r.name, day=day, status="not_taken", kg=0.0, legs=[]))
            continue
        if e and e.status == "corrected" and e.legs:
            legs = _leg_lines(r, e.legs, list(reversed(e.legs)), day, "entered", factors)
            status: Status = "corrected"
        else:
            status = e.status if e else "expected"
            legs = _leg_lines(r, r.outbound, back, day, "entered" if e else "assumed", factors)
        out.append(Journey(route_id=r.id, name=r.name, day=day, status=status, kg=sum(l.kg for l in legs), legs=legs))
    return out


def journeys_between(book: RouteBook, start: date, end: date, log: Iterable[LogEntry],
                     factors: Iterable[Factor]) -> list[Journey]:
    factors, log = list(factors), list(log)
    out: list[Journey] = []
    d = start
    while d <= end:
        out.extend(journeys_on(book, d, log, factors))
        d += timedelta(days=1)
    return out


def routes_to_trips(book: RouteBook) -> list[TripInput]:
    """The schedule as monthly trips (for the what-if simulator): each motorised outbound leg, there and back,
    on the route's weekdays (half of them for alternate weeks). Exceptions and corrections are not included."""
    out = []
    for r in book.routes:
        days = len(r.weekdays) * (0.5 if r.frequency == "alternate_weeks" else 1)
        for i, leg in enumerate(r.outbound):
            if leg.mode in ZERO_MODES or not leg.factor_id:
                continue
            out.append(TripInput(id=f"{r.id}:{i}", label=f"{r.name} ({leg.mode.replace('_', '-')})", mode=leg.mode,
                                 factor_id=leg.factor_id, one_way_km=leg.km, days_per_week=days, occupancy=leg.occupancy))
    return out
