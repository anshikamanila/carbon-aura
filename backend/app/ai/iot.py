"""IoT lab session planner: the boards and tools on the bench vs the room's fans and AC for the same session.

Not AI: plain arithmetic through the engine's emission() so every bar has a formula and the grid factor.
Shows students that a microcontroller is tiny next to the room it sits in.
"""
import json
from datetime import date
from pathlib import Path

from pydantic import BaseModel, Field

from app.engine.campus import Campus
from app.engine.emission import Activity, EmissionLine, emission, fmt

CATALOG = Path(__file__).with_name("iot.json")


class SessionItem(BaseModel):
    part_id: str
    count: int = Field(ge=0, le=500)
    on_pct: float = Field(ge=0, le=100)


class SessionPlan(BaseModel):
    room_id: str = "iotlab"
    hours: float = Field(gt=0, le=24)
    items: list[SessionItem]


class PlanRow(BaseModel):
    label: str
    group: str          # "bench" or "room"
    kwh: float
    line: EmissionLine


def parts() -> dict[str, dict]:
    return {p["id"]: p for p in json.loads(CATALOG.read_text(encoding="utf-8"))["parts"]}


def plan_session(plan: SessionPlan, campus: Campus, catalog: dict, factors, on: date) -> list[PlanRow]:
    rows = []

    def add(label: str, group: str, count: float, watts: float, share: float, prov: str, share_label: str):
        kwh = count * watts * plan.hours * share / 1000
        qf = f"{fmt(count)} × {fmt(watts)} W × {fmt(plan.hours)} h × {share_label} ÷ 1000"
        line = emission(Activity(id=f"{group}:{label}", kind="load", label=label, quantity=round(kwh, 9), unit="kWh",
                                 provenance=prov, factor_id="grid_india", on_date=on, quantity_formula=qf), factors)
        rows.append(PlanRow(label=label, group=group, kwh=kwh, line=line))

    cat = parts()
    for it in plan.items:
        p = cat[it.part_id]
        if it.count:
            add(p["label"], "bench", it.count, p["watts"], it.on_pct / 100, "assumed", f"{fmt(it.on_pct)}% on")
    room = next((r for r in campus.rooms if r.id == plan.room_id), None)
    if room:
        for ld in room.loads:
            app = catalog[ld.appliance_id]
            if app.category in {"fan", "ac", "lighting"}:
                add(f"Room: {app.label}", "room", ld.count, ld.watts, ld.duty_cycle, ld.watts_provenance,
                    f"{fmt(ld.duty_cycle)} duty cycle")
    return sorted(rows, key=lambda r: r.kwh, reverse=True)
