"""Campus and organisation dashboard data: this year's carbon budget, a load heatmap and the labs simulator.

Budget: "used so far" comes from measured data (campus bills and fuel logs; organisation monthly records) for the
calendar year to date; "predicted this year" is the engine's prediction; the goal is set by an administrator (campus) or
derived from the organisation's target (baseline × (1 − target)). Nothing is invented: the default campus goal is
labelled as a default.

Heatmap (campus): each load's kW spread over the hours it runs, using an assumed daily window per calendar
(teaching rooms 09:00 onward on weekdays, hostel from 18:00, all-year loads round the clock). It is a model of when
power is drawn, recomputed every minute so the "now" column moves; live meter data can replace it later.
"""
import calendar
import json
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import select

from app.api.campus import _doc, stored_campus
from app.auth import MembershipOut, campus_admin, campus_member, org_member
from app.data.loader import load_catalog, load_factors
from app.db import TransportDoc, session
from app.engine.campus import Campus, campus_predict
from app.engine.emission import Activity, emission
from app.engine.labs import LabItem, LabSession, lab_result
from app.engine.org import Period, facility_lines, org_footprint
from app.engine.transport import Transport, transport_month

router = APIRouter(prefix="/api")
LABS = Path(__file__).resolve().parents[1] / "data" / "lab_equipment.json"
IOT = Path(__file__).resolve().parents[1] / "ai" / "iot.json"
DEFAULT_GOAL_CUT = 0.10     # default campus goal: 10% below the prediction, until an administrator sets one


def _window(calendar: str, hours: float, weekday: int) -> list[float]:
    """Share of each hour (0..23) a load runs on this weekday under the assumed schedule."""
    share = [0.0] * 24
    if hours <= 0:
        return share
    if calendar == "academic" and weekday >= 5:
        return share
    if hours >= 24:
        return [1.0] * 24
    start = 18 if calendar == "hostel" else 9
    left = hours
    h = start
    while left > 0:
        share[h % 24] += min(1.0, left)
        left -= 1
        h += 1
    return share


def _bills_kg(c: Campus, year: int, factors) -> tuple[float, list[str]]:
    kg, months = 0.0, []
    for b in c.electricity_bills:
        if b.period.startswith(str(year)):
            y, m = (int(x) for x in b.period.split("-"))
            kg += emission(Activity(id=f"bill:{b.period}", kind="electricity", label="bill", quantity=b.quantity, unit="kWh",
                                    provenance="measured", factor_id="grid_india", on_date=date(y, m, 15)), factors).kg
            months.append(b.period)
    for log, fid, unit in ((c.generator_diesel_log, "fuel_diesel", "L"), (c.canteen_lpg_log, "fuel_lpg", "kg")):
        for e in log:
            if e.period.startswith(str(year)):
                y, m = (int(x) for x in e.period.split("-"))
                kg += emission(Activity(id=f"{fid}:{e.period}", kind="fuel", label=fid, quantity=e.quantity, unit=unit,
                                        provenance="measured", factor_id=fid, on_date=date(y, m, 15)), factors).kg
    return kg, sorted(months)


def _budget(predicted: float, goal: float, used: float, months: list[str], goal_note: str) -> dict:
    return {"predicted_kg": predicted, "goal_kg": goal, "used_kg": used, "remaining_kg": max(goal - used, 0.0),
            "over_kg": max(used - goal, 0.0), "pace_gap_kg": predicted - goal, "months_measured": months, "goal_note": goal_note}


@router.get("/campus/overview")
def campus_overview(m: MembershipOut = Depends(campus_member)) -> dict:
    factors, cat = load_factors(), load_catalog()
    c, is_sample = stored_campus(m.doc_id)
    pred = campus_predict(c, cat, factors)
    now = datetime.now()
    year = max((b.period[:4] for b in c.electricity_bills), default=str(now.year))
    used, months = _bills_kg(c, int(year), factors)
    goal = c.annual_goal_kg if c.annual_goal_kg else pred.summary.total_kg * (1 - DEFAULT_GOAL_CUT)
    note = "set by your administrator" if c.annual_goal_kg else f"default: {int(DEFAULT_GOAL_CUT * 100)}% below the prediction until an administrator sets a goal"

    by_building: dict[str, list[float]] = defaultdict(lambda: [0.0] * 24)
    rooms = {r.id: r for r in c.rooms}
    for r in pred.rooms:
        room = rooms[r.id]
        for ld in room.loads:
            kw = ld.count * ld.watts * ld.duty_cycle / 1000
            for h, sh in enumerate(_window(ld.calendar, ld.hours_per_day, now.weekday())):
                by_building[room.building][h] += kw * sh
    grid = factors and next(f for f in factors if f.id == "grid_india_fy2025_26").value
    heat = [{"name": b, "kw": [round(x, 2) for x in v], "kg_per_hour": [round(x * grid, 2) for x in v]}
            for b, v in sorted(by_building.items(), key=lambda kv: -sum(kv[1]))]

    with session() as s:
        d = s.exec(select(TransportDoc).where(TransportDoc.owner_kind == "campus", TransportDoc.doc_id == m.doc_id)).first()
    tr = transport_month(Transport.model_validate_json(d.transport_json), c.on_date, factors) if d else None
    buildings = defaultdict(float)
    for r in pred.rooms:
        buildings[rooms[r.id].building] += r.kg
    return {
        "name": c.name, "is_sample": is_sample, "year": int(year),
        "budget": _budget(pred.summary.total_kg, goal, used, months, note),
        "scopes": {"1": pred.by_scope.get(1, 0.0), "2": pred.by_scope.get(2, 0.0),
                   "3": (tr.by_scope.get(3, 0.0) * 12) if tr else 0.0},
        "scope3_note": "Scope 3 = commuting and contracted buses from the Transport page, one month × 12. Not included in the room prediction.",
        "heatmap": {"rows": heat, "hours": list(range(24)), "now_hour": now.hour, "now_minute": now.minute,
                    "updated": now.isoformat(timespec="seconds"), "weekday": now.strftime("%A"),
                    "note": "Modelled from each load's hours per day with an assumed daily window (teaching rooms from 09:00 "
                            "on weekdays, hostel from 18:00, all-year loads all day). Refreshes every minute; meter data can replace it."},
        "buildings": [{"name": k, "kg": v} for k, v in sorted(buildings.items(), key=lambda kv: -kv[1])],
        "summary": pred.summary.model_dump(), "kwh": pred.kwh,
    }


class GoalIn(BaseModel):
    goal_kg: Optional[float] = Field(default=None, gt=0)   # None = back to the default


@router.put("/campus/goal")
def set_goal(b: GoalIn, m: MembershipOut = Depends(campus_admin)) -> dict:
    with session() as s:
        d = _doc(s, m.doc_id)
        c = Campus.model_validate_json(d.campus_json)
        c.annual_goal_kg = b.goal_kg
        d.campus_json = c.model_dump_json()
        s.add(d)
        s.commit()
    return {"goal_kg": b.goal_kg}


@router.get("/org/overview")
def org_overview(m: MembershipOut = Depends(org_member)) -> dict:
    from app.api.org import campus_predictions, stored_org
    org, is_sample = stored_org()
    factors, cps = load_factors(), campus_predictions()
    months = sorted({mo.period for f in org.facilities for mo in f.months})
    last = months[-1]
    year = int(last[:4])
    ytd = Period(start=f"{year}-01", end=last)
    used = org_footprint(org, ytd, factors, cps).summary.total_kg
    rest = [f"{year - 1}-{mm:02d}" for mm in range(int(last[5:]) + 1, 13)]
    rest_kg = org_footprint(org, Period(start=rest[0], end=rest[-1]), factors, cps).summary.total_kg if rest else 0.0
    base = org_footprint(org, org.target.baseline, factors, cps).summary.total_kg if org.target else None
    goal = base * (1 - org.target.target_pct) if base else used + rest_kg
    note = (f"organisation target: {int(org.target.target_pct * 100)}% below the baseline {org.target.baseline.start} to "
            f"{org.target.baseline.end}" if org.target else "no target set")

    window = Period(start=months[-12], end=last)
    heat: dict[str, dict[str, float]] = {}
    for fac in org.facilities:
        row = defaultdict(float)
        for l in facility_lines(fac, window, factors, cps):
            if ".." in l.period:            # a linked campus's annual figure: spread evenly over the months
                for mo in window.months():
                    row[mo] += l.line.kg / len(window.months())
            else:
                row[l.period] += l.line.kg
        heat[fac.name] = row
    cur = org_footprint(org, window, factors, cps)
    return {
        "name": org.name, "is_sample": is_sample, "year": year,
        "budget": _budget(used + rest_kg, goal, used, [mo for mo in months if mo.startswith(str(year))],
                          note + (f"; predicted = Jan–{calendar.month_abbr[int(last[5:])]} measured + the same months last year for the rest" if rest else "")),
        "scopes": {str(k): v for k, v in cur.by_scope.items()},
        "heatmap": {"rows": [{"name": n, "kg": [round(r.get(mo, 0.0), 1) for mo in window.months()]} for n, r in heat.items()],
                    "months": window.months(), "now_month": last, "updated": datetime.now().isoformat(timespec="seconds"),
                    "note": "Monthly CO2e per facility from the monthly records (a linked campus is spread evenly). Refreshes every minute."},
        "facilities": [{"name": f.name, "kg": f.kg} for f in sorted(cur.by_facility, key=lambda x: -x.kg)],
    }


# ---------- labs ----------

def _lab_types() -> list[dict]:
    d = json.loads(LABS.read_text(encoding="utf-8"))
    iot = json.loads(IOT.read_text(encoding="utf-8"))["parts"]
    out = []
    for lt in d["lab_types"]:
        eq = lt["equipment"]
        if eq == "iot":
            eq = [{"id": p["id"], "label": p["label"], "watts": p["watts"], "count": 0, "duty": 1.0} for p in iot]
            for want, n in (("esp32", 15), ("soldering_iron", 4), ("laptop", 15), ("bench_psu", 4)):
                for e in eq:
                    if e["id"] == want:
                        e["count"] = n
        out.append({**lt, "equipment": eq})
    return out


@router.get("/campus/labs")
def labs(m: MembershipOut = Depends(campus_member)) -> dict:
    d = json.loads(LABS.read_text(encoding="utf-8"))
    c, _ = stored_campus(m.doc_id)
    return {"lab_types": _lab_types(), "ac_cop": d["ac_cop"], "note": d["_note"],
            "campus_labs": [{"id": r.id, "name": r.name} for r in c.rooms if r.type == "lab"]}


class LabCompare(BaseModel):
    baseline: LabSession
    scenario: LabSession


@router.post("/campus/labs/compare")
def labs_compare(b: LabCompare, m: MembershipOut = Depends(campus_member)) -> dict:
    c, _ = stored_campus(m.doc_id)
    f = load_factors()
    a, s = lab_result(b.baseline, c.on_date, f), lab_result(b.scenario, c.on_date, f)
    return {"baseline": a.model_dump(), "scenario": s.model_dump(), "saved_kg": a.kg - s.kg,
            "saved_pct": (a.kg - s.kg) / a.kg if a.kg else 0.0}


__all__ = ["router", "LabItem"]
