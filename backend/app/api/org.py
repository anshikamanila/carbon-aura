"""Organization mode endpoints (Organization → Facilities, on top of the existing engine)."""
from collections import defaultdict
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import select

from app.api.campus import stored_campus
from app.auth import org_member
from app.data.loader import load_campus_actions, load_catalog, load_factors, load_org_actions
from app.db import OrgDoc, session
from app.engine.actions import Prices, rank_actions
from app.engine.campus import CampusPrediction, campus_predict
from app.engine.org import (BOUNDARY_CAVEAT, Organization, Period, compare_periods, facility_average_inputs,
                            facility_lines, org_footprint, track_target)
from app.engine.personal import summarise
from app.engine.planner import plan_target
from app.engine.reconcile import reconcile_months

router = APIRouter(prefix="/api/org", dependencies=[Depends(org_member)])
LPG_PRICE_PLACEHOLDER = 60.0   # same placeholder as actions.json; offices rarely use LPG


def stored_org() -> tuple[Organization, bool]:
    with session() as s:
        d = s.exec(select(OrgDoc).where(OrgDoc.is_sample == True)).first()  # noqa: E712
        if d is None:
            raise HTTPException(status_code=404, detail="organization not seeded")
        return Organization.model_validate_json(d.org_json), d.is_sample


def campus_predictions() -> dict[str, CampusPrediction]:
    # One campus exists today (the SAMPLE campus); facilities link to it as "sample-campus".
    return {"sample-campus": campus_predict(stored_campus()[0], load_catalog(), load_factors())}


def _period(org: Organization, start: Optional[str], end: Optional[str]) -> Period:
    if start and end:
        return Period(start=start, end=end, label=f"{start} to {end}")
    return org.target.current if org.target else Period(start="2025-11", end="2026-10")


@router.get("")
def get_org() -> dict:
    org, is_sample = stored_org()
    months = sorted({m.period for f in org.facilities for m in f.months})
    return {"name": org.name, "is_sample": is_sample, "caveat": BOUNDARY_CAVEAT,
            "target": org.target.model_dump() if org.target else None,
            "first_month": months[0] if months else None, "last_month": months[-1] if months else None,
            "facilities": [{"id": f.id, "name": f.name, "city": f.city, "type": f.type, "campus_id": f.campus_id,
                            "commute": f.commute.model_dump() if f.commute else None} for f in org.facilities]}


@router.get("/footprint")
def footprint(start: Optional[str] = None, end: Optional[str] = None, include_lines: bool = False) -> dict:
    org, _ = stored_org()
    fp = org_footprint(org, _period(org, start, end), load_factors(), campus_predictions())
    return fp.model_dump(exclude=None if include_lines else {"lines"})


@router.get("/target")
def target() -> dict:
    org, _ = stored_org()
    if not org.target:
        raise HTTPException(status_code=404, detail="no target set")
    cmp = compare_periods(org, org.target.baseline, org.target.current, load_factors(), campus_predictions())
    return {"target": org.target.model_dump(), "progress": track_target(cmp.a_kg, cmp.b_kg, org.target.target_pct).model_dump(),
            "comparison": cmp.model_dump()}


@router.get("/facility/{facility_id}")
def facility(facility_id: str, start: Optional[str] = None, end: Optional[str] = None) -> dict:
    org, _ = stored_org()
    fac = next((f for f in org.facilities if f.id == facility_id), None)
    if fac is None:
        raise HTTPException(status_code=404, detail="facility not found")
    per = _period(org, start, end)
    factors, cps = load_factors(), campus_predictions()
    lines = facility_lines(fac, per, factors, cps)
    s = summarise([l.line for l in lines])
    monthly: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for l in lines:
        if ".." not in l.period:
            monthly[l.period][l.line.category] += l.line.kg
    out = {"facility": {k: getattr(fac, k) for k in ("id", "name", "city", "type", "campus_id")},
           "commute": fac.commute.model_dump() if fac.commute else None,
           "period": per.model_dump(), "summary": s.model_dump(),
           "by_scope": {sc: sum(l.line.kg for l in lines if l.line.scope == sc) for sc in (1, 2, 3)},
           "monthly": [{"period": p, **cats} for p, cats in sorted(monthly.items())],
           "lines": [l.model_dump() for l in lines], "caveat": BOUNDARY_CAVEAT}
    tariff = load_campus_actions()[1]
    if fac.campus_id:
        c = stored_campus()[0]
        lib, _ = load_campus_actions()
        out["campus"] = {
            "reconcile": reconcile_months(cps[fac.campus_id].kwh, [(b.period, b.quantity) for b in c.electricity_bills]).model_dump(),
            "plan_20": plan_target(c, 0.2, list(lib), tariff, load_catalog(), factors).model_dump(include={"message", "achieved_pct", "steps"}),
        }
    else:
        inputs = facility_average_inputs(fac, per)
        ranked = rank_actions(inputs, list(load_org_actions()), Prices(tariff_inr_per_kwh=tariff, lpg_inr_per_kg=LPG_PRICE_PLACEHOLDER), factors)
        out["actions"] = {"basis": f"average month of {per.start} to {per.end} × 12; tariff ₹{tariff}/kWh (placeholder)",
                          "ranked": [r.model_dump() for r in ranked]}
    return out


@router.get("/compare-facilities")
def compare_facilities(a: str, b: str, start: Optional[str] = None, end: Optional[str] = None) -> dict:
    org, _ = stored_org()
    fp = org_footprint(org, _period(org, start, end), load_factors(), campus_predictions())
    by_id = {t.id: t for t in fp.by_facility}
    if a not in by_id or b not in by_id:
        raise HTTPException(status_code=404, detail="facility not found")
    heads = {f.id: (f.commute.headcount if f.commute else None) for f in org.facilities}
    return {"period": fp.period.model_dump(), "caveat": BOUNDARY_CAVEAT,
            "facilities": [by_id[x].model_dump() | {"headcount": heads[x],
                                                     "kg_per_head": (by_id[x].kg / heads[x]) if heads[x] else None} for x in (a, b)]}
