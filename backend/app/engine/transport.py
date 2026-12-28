"""Bus and fleet routes for campus and organisation mode, plus aggregated commuting.

Per route and month:
  vehicle-km = buses × km per trip × trips per day × operating days
  energy     = the logged fuel (L / kg / kWh) if entered, otherwise vehicle-km ÷ km per L (or kg),
               or vehicle-km × kWh per km for electric buses. Economy figures are the user's own inputs.
  emissions  = energy × the sourced factor (diesel / CNG per L or kg; grid for electric) via emission().
Owned vehicles are scope 1 (scope 2 for the electricity of electric buses); a contracted operator is scope 3.
Per passenger: emissions ÷ (riders per trip × trips). Nothing is estimated from a per-bus-km factor, because
no sourced Indian per-bus-km factor is in the factor table.
"""
from datetime import date
from typing import Iterable, Literal, Optional

from pydantic import BaseModel, Field

from app.engine.emission import Activity, EmissionLine, emission, fmt
from app.engine.factors import Factor
from app.engine.org import Commute
from app.engine.personal import summarise

FUEL = {"diesel": ("fuel_diesel", "L"), "cng": ("fuel_cng", "kg"), "electric": ("grid_india", "kWh")}


class BusRoute(BaseModel):
    id: str
    name: str
    vehicle_type: Literal["diesel", "cng", "electric"]
    vehicle_label: str = "Bus"
    ownership: Literal["owned", "contracted"] = "owned"
    buses: int = Field(ge=0)
    km_per_trip: float = Field(ge=0)
    trips_per_day: float = Field(ge=0)        # per bus
    days_per_month: float = Field(ge=0, le=31)
    riders_per_trip: float = Field(ge=0)      # average occupancy
    seats: Optional[int] = None
    km_per_unit: Optional[float] = Field(default=None, gt=0)   # km per L (diesel) or per kg (CNG)
    kwh_per_km: Optional[float] = Field(default=None, gt=0)    # electric
    logged_fuel_per_month: Optional[float] = Field(default=None, ge=0)   # measured L / kg / kWh, overrides economy
    schedule: str = ""                         # e.g. "07:30 and 17:15, Mon–Sat"
    provenance: Literal["measured", "entered", "assumed"] = "entered"


class Transport(BaseModel):
    routes: list[BusRoute] = []
    commute: Optional[Commute] = None          # aggregated: headcount × mode shares, never individual journeys


class RouteResult(BaseModel):
    id: str
    name: str
    vehicle_type: str
    vehicle_label: str
    buses: int
    vehicle_km: float
    energy: float
    energy_unit: str
    energy_basis: str
    kg: float
    low: float
    high: float
    per_bus_kg: Optional[float]
    passenger_trips: float
    per_passenger_trip_kg: Optional[float]
    per_passenger_km_kg: Optional[float]
    occupancy_pct: Optional[float]
    line: Optional[EmissionLine]
    schedule: str
    notes: list[str] = []


class TransportResult(BaseModel):
    month_label: str
    routes: list[RouteResult]
    commute_lines: list[EmissionLine]
    fleet_kg: float
    commute_kg: float
    total_kg: float
    by_scope: dict[int, float]


def route_month(r: BusRoute, on: date, factors: list[Factor]) -> RouteResult:
    vkm = r.buses * r.km_per_trip * r.trips_per_day * r.days_per_month
    fid, unit = FUEL[r.vehicle_type]
    notes: list[str] = []
    vkm_f = f"{r.buses} buses × {fmt(r.km_per_trip)} km × {fmt(r.trips_per_day)} trips/day × {fmt(r.days_per_month)} days = {fmt(round(vkm, 1))} vehicle-km"
    energy: Optional[float] = None
    if r.logged_fuel_per_month is not None:
        energy, basis, prov = r.logged_fuel_per_month, f"logged {fmt(r.logged_fuel_per_month)} {unit} this month", "measured"
    elif r.vehicle_type == "electric" and r.kwh_per_km:
        energy, basis, prov = vkm * r.kwh_per_km, f"{vkm_f} × {fmt(r.kwh_per_km)} kWh/km", r.provenance
    elif r.vehicle_type != "electric" and r.km_per_unit:
        energy, basis, prov = vkm / r.km_per_unit, f"{vkm_f} ÷ {fmt(r.km_per_unit)} km/{unit}", r.provenance
    else:
        basis, prov = "no fuel log and no fuel economy entered", r.provenance
        notes.append("Add a monthly fuel log or the fuel economy to calculate emissions.")
    line = None
    if energy is not None:
        line = emission(Activity(id=f"bus:{r.id}", kind="fuel" if unit != "kWh" else "electricity",
                                 label=f"{r.name} ({r.vehicle_label})", quantity=round(energy, 6), unit=unit, provenance=prov,
                                 factor_id=fid, on_date=on, quantity_formula=basis), factors)
        scope = 3 if r.ownership == "contracted" else (2 if r.vehicle_type == "electric" else 1)
        line = line.model_copy(update={"scope": scope, "category": "transport",
                                       "flags": line.flags + ([f"{r.ownership}_fleet"])})
    kg = line.kg if line else 0.0
    ptrips = r.riders_per_trip * r.trips_per_day * r.days_per_month * r.buses
    pkm = ptrips * r.km_per_trip
    return RouteResult(
        id=r.id, name=r.name, vehicle_type=r.vehicle_type, vehicle_label=r.vehicle_label, buses=r.buses, vehicle_km=vkm,
        energy=energy or 0.0, energy_unit=unit, energy_basis=basis, kg=kg, low=line.low if line else 0.0,
        high=line.high if line else 0.0, per_bus_kg=kg / r.buses if r.buses and line else None, passenger_trips=ptrips,
        per_passenger_trip_kg=kg / ptrips if ptrips and line else None, per_passenger_km_kg=kg / pkm if pkm and line else None,
        occupancy_pct=(r.riders_per_trip / r.seats) if r.seats else None, line=line, schedule=r.schedule, notes=notes)


def commute_month(c: Commute, on: date, factors: list[Factor], prefix: str = "commute") -> list[EmissionLine]:
    """Same rule as organisation mode: headcount × share × average one-way km × 2 × days (aggregated, no individuals)."""
    out = []
    for j, md in enumerate(c.modes):
        km = c.headcount * md.share * md.avg_one_way_km * 2 * c.working_days_per_month
        if km <= 0 or not md.factor_id:
            continue
        qf = (f"{c.headcount} people × {fmt(md.share * 100)}% × {fmt(md.avg_one_way_km)} km × 2 × "
              f"{fmt(c.working_days_per_month)} days")
        out.append(emission(Activity(id=f"{prefix}{j}", kind="trip", label=f"Commuting by {md.label}", quantity=round(km, 6),
                                     unit="km", provenance=c.provenance, factor_id=md.factor_id, on_date=on,
                                     occupancy=md.occupancy, quantity_formula=qf), factors))
    return out


def transport_month(t: Transport, on: date, factors: Iterable[Factor]) -> TransportResult:
    factors = list(factors)
    routes = [route_month(r, on, factors) for r in t.routes]
    commute = commute_month(t.commute, on, factors) if t.commute else []
    fleet_kg = sum(r.kg for r in routes)
    commute_kg = sum(l.kg for l in commute)
    lines = [r.line for r in routes if r.line] + commute
    return TransportResult(month_label=on.strftime("%B %Y"), routes=routes, commute_lines=commute, fleet_kg=fleet_kg,
                           commute_kg=commute_kg, total_kg=fleet_kg + commute_kg,
                           by_scope={s: sum(l.kg for l in lines if l.scope == s) for s in (1, 2, 3)})


class TransportChange(BaseModel):
    route_id: str
    buses: Optional[int] = None
    trips_per_day: Optional[float] = None
    riders_per_trip: Optional[float] = None
    km_per_trip: Optional[float] = None
    vehicle_type: Optional[Literal["diesel", "cng", "electric"]] = None
    km_per_unit: Optional[float] = None
    kwh_per_km: Optional[float] = None


def apply_transport(t: Transport, changes: list[TransportChange]) -> Transport:
    """Apply to a copy; a changed vehicle type or route drops the old fuel log (it no longer describes the route)."""
    t = t.model_copy(deep=True)
    for c in changes:
        r = next((x for x in t.routes if x.id == c.route_id), None)
        if r is None:
            raise ValueError(f"unknown route {c.route_id}")
        upd = c.model_dump(exclude_none=True, exclude={"route_id"})
        if any(k in upd for k in ("vehicle_type", "km_per_trip", "buses", "trips_per_day")) and r.logged_fuel_per_month:
            # Keep the route's own measured economy (logged fuel ÷ vehicle-km) so the change is recomputed, not zeroed.
            vkm = r.buses * r.km_per_trip * r.trips_per_day * r.days_per_month
            if vkm:
                if r.vehicle_type == "electric":
                    r.kwh_per_km = r.kwh_per_km or r.logged_fuel_per_month / vkm
                else:
                    r.km_per_unit = r.km_per_unit or vkm / r.logged_fuel_per_month
            r.logged_fuel_per_month = None
        for k, v in upd.items():
            setattr(r, k, v)
    return t


def summary_of(result: TransportResult):
    return summarise([r.line for r in result.routes if r.line] + result.commute_lines)
