"""Campus mode: bottom-up prediction from rooms, loads and schedules, plus the what-if simulator.

kWh per load = count × watts × hours/day × days/year × duty cycle ÷ 1000.
Diesel (generator) and LPG (canteen) are scope 1 lines for the whole campus.
"""
from datetime import date
from typing import Iterable, Optional

from pydantic import BaseModel, Field

from app.engine.emission import Activity, EmissionLine, Provenance, emission, fmt
from app.engine.factors import Factor
from app.engine.personal import Summary, summarise


class Appliance(BaseModel):
    id: str
    label: str
    category: str            # fan / lighting / ac / computing / lab / kitchen / server / other
    watts: float
    duty_cycle: float = 1.0  # share of on-time the appliance actually draws its rated power (AC compressor, fridge)
    quality: str = "unverified"
    note: str = ""


class Load(BaseModel):
    id: str
    appliance_id: str
    count: float = Field(ge=0)
    watts: float = Field(ge=0)
    watts_provenance: Provenance = "assumed"   # catalog value until someone measures it
    duty_cycle: float = Field(default=1.0, gt=0, le=1)
    hours_per_day: float = Field(ge=0, le=24)
    calendar: str = "academic"                 # key into Campus.calendars


class Room(BaseModel):
    id: str
    name: str
    type: str
    loads: list[Load]
    building: str = "Main building"            # for building-level comparisons


class FuelLogEntry(BaseModel):
    period: str
    quantity: float = Field(ge=0)


class Campus(BaseModel):
    name: str
    year_label: str = ""
    on_date: date
    calendars: dict[str, float]               # e.g. {"academic": 220, "all_year": 365} days per year
    rooms: list[Room]
    generator_diesel_log: list[FuelLogEntry] = []   # litres
    canteen_lpg_log: list[FuelLogEntry] = []        # kg
    electricity_bills: list[FuelLogEntry] = []      # actual monthly kWh from the bills (for reconciliation)
    fuel_provenance: Provenance = "measured"
    annual_goal_kg: Optional[float] = None          # set by a campus administrator (dashboard budget)


class LoadResult(BaseModel):
    load_id: str
    appliance_id: str
    label: str
    category: str
    count: float
    watts: float
    hours_per_day: float
    days: float
    kwh: float
    line: EmissionLine


class RoomResult(BaseModel):
    id: str
    name: str
    type: str
    building: str = "Main building"
    kwh: float
    kg: float
    low: float
    high: float
    rank: int
    loads: list[LoadResult]


class CampusPrediction(BaseModel):
    kwh: float
    rooms: list[RoomResult]              # ranked by kg, largest first
    site_lines: list[EmissionLine]       # scope 1: diesel, LPG
    summary: Summary                     # everything: total, range, categories, provenance share
    by_scope: dict[int, float]


def load_kwh(load: Load, calendars: dict[str, float]) -> tuple[float, str]:
    days = calendars[load.calendar]
    kwh = load.count * load.watts * load.hours_per_day * days * load.duty_cycle / 1000
    duty = f" × {fmt(load.duty_cycle)} duty cycle" if load.duty_cycle != 1 else ""
    formula = (f"{fmt(load.count)} × {fmt(load.watts)} W × {fmt(load.hours_per_day)} h × {fmt(days)} days"
               f"{duty} ÷ 1000 = {fmt(round(kwh, 3))} kWh")
    return kwh, formula


def campus_predict(campus: Campus, catalog: dict[str, Appliance], factors: Iterable[Factor]) -> CampusPrediction:
    factors = list(factors)
    rooms: list[RoomResult] = []
    all_lines: list[EmissionLine] = []
    for room in campus.rooms:
        results = []
        for ld in room.loads:
            app = catalog[ld.appliance_id]
            kwh, qf = load_kwh(ld, campus.calendars)
            line = emission(Activity(
                id=f"{room.id}:{ld.id}", kind="load", label=f"{room.name}: {app.label}", quantity=round(kwh, 6),
                unit="kWh", provenance=ld.watts_provenance, factor_id="grid_india", on_date=campus.on_date,
                quantity_formula=qf), factors)
            flags = list(line.flags)
            if ld.watts_provenance == "assumed" and app.quality == "unverified":
                flags.append("unverified_wattage")
            line = line.model_copy(update={"category": app.category, "flags": flags})
            results.append(LoadResult(load_id=ld.id, appliance_id=app.id, label=app.label, category=app.category,
                                      count=ld.count, watts=ld.watts, hours_per_day=ld.hours_per_day,
                                      days=campus.calendars[ld.calendar], kwh=kwh, line=line))
            all_lines.append(line)
        s = summarise([r.line for r in results])
        rooms.append(RoomResult(id=room.id, name=room.name, type=room.type, building=room.building, kwh=sum(r.kwh for r in results),
                                kg=s.total_kg, low=s.low, high=s.high, rank=0, loads=results))
    rooms.sort(key=lambda r: r.kg, reverse=True)
    for i, r in enumerate(rooms, 1):
        r.rank = i

    site: list[EmissionLine] = []
    for log, fid, unit, label in [(campus.generator_diesel_log, "fuel_diesel", "L", "Diesel generator"),
                                  (campus.canteen_lpg_log, "fuel_lpg", "kg", "Canteen LPG")]:
        if log:
            qty = sum(e.quantity for e in log)
            qf = f"sum of {len(log)} logged months ({log[0].period} to {log[-1].period})"
            site.append(emission(Activity(id=fid, kind="fuel", label=label, quantity=qty, unit=unit,
                                          provenance=campus.fuel_provenance, factor_id=fid, on_date=campus.on_date,
                                          quantity_formula=qf), factors))
    lines = all_lines + site
    by_scope: dict[int, float] = {}
    for l in lines:
        by_scope[l.scope] = by_scope.get(l.scope, 0.0) + l.kg
    return CampusPrediction(kwh=sum(r.kwh for r in rooms), rooms=rooms, site_lines=site,
                            summary=summarise(lines), by_scope=by_scope)


# ---- what-if simulator -------------------------------------------------------

class CampusChange(BaseModel):
    op: str                          # set_hours / set_count / swap_appliance / scale_hours
    room_id: Optional[str] = None    # None = every room
    load_id: Optional[str] = None
    category: Optional[str] = None   # e.g. "ac", "lighting", "fan"
    room_types: Optional[list[str]] = None   # limit to these room types (e.g. classrooms, labs)
    value: Optional[float] = None
    from_appliance: Optional[str] = None
    to_appliance: Optional[str] = None


def apply_campus_changes(campus: Campus, changes: list[CampusChange], catalog: dict[str, Appliance]) -> Campus:
    scen = campus.model_copy(deep=True)
    for c in changes:
        for room in scen.rooms:
            if c.room_id and room.id != c.room_id:
                continue
            if c.room_types and room.type not in c.room_types:
                continue
            for ld in room.loads:
                if c.load_id and ld.id != c.load_id:
                    continue
                if c.category and catalog[ld.appliance_id].category != c.category:
                    continue
                if c.op == "set_hours":
                    ld.hours_per_day = min(max(c.value or 0, 0), 24)
                elif c.op == "scale_hours":
                    ld.hours_per_day = min(ld.hours_per_day * (c.value or 0), 24)
                elif c.op == "set_count":
                    ld.count = max(c.value or 0, 0)
                elif c.op == "swap_appliance":
                    if ld.appliance_id == c.from_appliance:
                        new = catalog[c.to_appliance]  # type: ignore[index]
                        ld.appliance_id, ld.watts, ld.duty_cycle, ld.watts_provenance = new.id, new.watts, new.duty_cycle, "assumed"
                else:
                    raise ValueError(f"unknown campus change: {c.op}")
    return scen


class RoomDelta(BaseModel):
    id: str
    name: str
    baseline_kg: float
    scenario_kg: float
    saved_kg: float


class CampusComparison(BaseModel):
    baseline_kg: float
    scenario_kg: float
    saved_kg: float
    saved_pct: float
    baseline_kwh: float
    scenario_kwh: float
    rooms: list[RoomDelta]
    baseline: CampusPrediction
    scenario: CampusPrediction


def compare_campus(campus: Campus, changes: list[CampusChange], catalog: dict[str, Appliance],
                   factors: Iterable[Factor]) -> CampusComparison:
    factors = list(factors)
    b = campus_predict(campus, catalog, factors)
    s = campus_predict(apply_campus_changes(campus, changes, catalog), catalog, factors)
    sk = {r.id: r.kg for r in s.rooms}
    rooms = sorted((RoomDelta(id=r.id, name=r.name, baseline_kg=r.kg, scenario_kg=sk[r.id], saved_kg=r.kg - sk[r.id])
                    for r in b.rooms), key=lambda d: d.saved_kg, reverse=True)
    saved = b.summary.total_kg - s.summary.total_kg
    return CampusComparison(baseline_kg=b.summary.total_kg, scenario_kg=s.summary.total_kg, saved_kg=saved,
                            saved_pct=saved / b.summary.total_kg if b.summary.total_kg else 0.0,
                            baseline_kwh=b.kwh, scenario_kwh=s.kwh, rooms=rooms, baseline=b, scenario=s)
