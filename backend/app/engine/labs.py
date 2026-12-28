"""Lab sessions for any lab type: equipment energy plus the hidden air-conditioning load from equipment heat.

  equipment kWh = count × watts × duty × hours/day × days ÷ 1000
  AC kWh        = equipment kWh ÷ COP   (only if the lab is air-conditioned: every electrical watt used indoors
                                          becomes heat the AC has to pump out)
  CO2e          = kWh × the dated CEA grid factor, via emission()
Wattages, duty shares and the COP are placeholders until measured (data/lab_equipment.json).
"""
from datetime import date
from typing import Iterable

from pydantic import BaseModel, Field

from app.engine.emission import Activity, EmissionLine, emission, fmt
from app.engine.factors import Factor


class LabItem(BaseModel):
    id: str
    label: str
    watts: float = Field(ge=0)
    count: float = Field(ge=0)
    duty: float = Field(default=1.0, ge=0, le=1)
    measured: bool = False


class LabSession(BaseModel):
    lab_type: str
    items: list[LabItem]
    hours_per_day: float = Field(ge=0, le=24)
    days: float = Field(ge=0, le=31)            # days in the period (a month by default)
    ac_cooled: bool = True
    cop: float = Field(default=3.0, gt=0.5, le=8)


class LabRow(BaseModel):
    id: str
    label: str
    kwh: float
    kg: float
    line: EmissionLine


class LabResult(BaseModel):
    rows: list[LabRow]
    equipment_kwh: float
    ac_kwh: float
    kwh: float
    kg: float
    ac_kg: float


def lab_result(s: LabSession, on: date, factors: Iterable[Factor]) -> LabResult:
    factors = list(factors)
    rows = []
    for it in s.items:
        kwh = it.count * it.watts * it.duty * s.hours_per_day * s.days / 1000
        if kwh <= 0:
            continue
        qf = f"{fmt(it.count)} × {fmt(it.watts)} W × {fmt(it.duty)} duty × {fmt(s.hours_per_day)} h × {fmt(s.days)} days ÷ 1000"
        line = emission(Activity(id=f"lab:{it.id}", kind="load", label=it.label, quantity=round(kwh, 6), unit="kWh",
                                 provenance="measured" if it.measured else "assumed", factor_id="grid_india", on_date=on,
                                 quantity_formula=qf), factors)
        rows.append(LabRow(id=it.id, label=it.label, kwh=kwh, kg=line.kg, line=line))
    eq = sum(r.kwh for r in rows)
    ac_kg = 0.0
    if s.ac_cooled and eq > 0:
        ac = eq / s.cop
        line = emission(Activity(id="lab:ac_heat", kind="load", label="Air conditioning to remove the equipment's heat",
                                 quantity=round(ac, 6), unit="kWh", provenance="assumed", factor_id="grid_india", on_date=on,
                                 quantity_formula=f"{fmt(round(eq, 2))} kWh of equipment heat ÷ COP {fmt(s.cop)}"), factors)
        rows.append(LabRow(id="ac_heat", label=line.label, kwh=ac, kg=line.kg, line=line))
        ac_kg = line.kg
    rows.sort(key=lambda r: r.kg, reverse=True)
    return LabResult(rows=rows, equipment_kwh=eq, ac_kwh=eq / s.cop if s.ac_cooled else 0.0, kwh=sum(r.kwh for r in rows),
                     kg=sum(r.kg for r in rows), ac_kg=ac_kg)
