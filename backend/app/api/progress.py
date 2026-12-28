"""Endpoints: history, before/after, trip what-if, action ranking."""
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import select

from app.auth import Principal, current_user
from app.data.loader import load_actions, load_factors
from app.db import ActionMarker, MonthlyRecord, Profile, session
from app.engine.actions import Prices, RankedAction, evaluate, rank_actions
from app.engine.history import before_after
from app.engine.personal import PersonalInputs, personal_footprint
from app.engine.trips import trip_compare

router = APIRouter(prefix="/api")

DEFAULT_TRIP_MODES = ["car_petrol_hatchback_lt1400", "auto_cng", "twowheeler_motorcycle_lt125", "bus_intracity", "metro_india"]


def _profile(s, who: Principal) -> Profile:
    return s.get(Profile, who.profile_id)


@router.get("/history")
def history(split: Optional[str] = None, verified_only: bool = False, who: Principal = Depends(current_user)) -> dict:
    factors = load_factors()
    with session() as s:
        p = _profile(s, who)
        recs = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == p.id).order_by(MonthlyRecord.period)).all()
        markers = s.exec(select(ActionMarker).where(ActionMarker.profile_id == p.id).order_by(ActionMarker.period)).all()
    fps = [personal_footprint(PersonalInputs.model_validate_json(r.inputs_json), factors) for r in recs]
    lib = {a.id: a.label for a in load_actions()[0]}
    split = split or (markers[0].period if markers else None)
    view = "verified_only" if verified_only else "all"
    return {
        "profile": {"id": p.id, "name": p.name, "is_sample": p.is_sample},
        "months": [{"period": f.period, "total_kg": getattr(f, view).total_kg, "low": getattr(f, view).low,
                    "high": getattr(f, view).high,
                    "by_category": {c.category: c.kg for c in getattr(f, view).by_category}} for f in fps],
        "markers": [{"action_id": m.action_id, "label": lib.get(m.action_id, m.action_id), "period": m.period} for m in markers],
        "before_after": before_after(fps, split, verified_only).model_dump() if split else None,
    }


class SaveMonth(BaseModel):
    inputs: PersonalInputs


@router.post("/history")
def save_month(body: SaveMonth, who: Principal = Depends(current_user)) -> dict:
    """Create or replace one month of the signed-in user's profile."""
    with session() as s:
        p = _profile(s, who)
        rec = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == p.id,
                                                 MonthlyRecord.period == body.inputs.period)).first()
        if rec is None:
            rec = MonthlyRecord(profile_id=p.id, period=body.inputs.period, inputs_json="", is_sample=p.is_sample)
        rec.inputs_json = body.inputs.model_dump_json()
        s.add(rec)
        s.commit()
    return {"saved": body.inputs.period}


class MarkerIn(BaseModel):
    action_id: str
    period: str


@router.post("/history/markers")
def add_marker(m: MarkerIn, who: Principal = Depends(current_user)) -> dict:
    if m.action_id not in {a.id for a in load_actions()[0]}:
        raise HTTPException(status_code=422, detail="unknown action")
    with session() as s:
        p = _profile(s, who)
        s.add(ActionMarker(profile_id=p.id, action_id=m.action_id, period=m.period, is_sample=p.is_sample))
        s.commit()
    return {"added": m.action_id}


class TripQuery(BaseModel):
    distance_km: float
    occupancy: float = 1
    days_per_week: float = 5
    modes: list[str] = DEFAULT_TRIP_MODES
    on_date: Optional[date] = None


@router.post("/trips/compare")
def trips(q: TripQuery) -> dict:
    try:
        res = trip_compare(q.distance_km, q.modes, q.occupancy, q.days_per_week, load_factors(), q.on_date or date.today())
    except (KeyError, ValueError) as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"results": [r.model_dump() for r in res],
            "notes": ["Occupancy divides per vehicle-km modes (car, auto, two-wheeler) only; bus and metro are already per passenger.",
                      "A cab's empty km between rides are not counted.",
                      "Per day = there and back. Per month = per day × days/week × 52/12."]}


def _default_prices() -> Prices:
    raw = load_actions()[1]
    return Prices(tariff_inr_per_kwh=raw["tariff_inr_per_kwh"]["value"], lpg_inr_per_kg=raw["lpg_inr_per_kg"]["value"])


@router.get("/actions")
def actions() -> dict:
    lib, prices = load_actions()
    return {"actions": [a.model_dump() for a in lib], "default_prices": prices}


class RankQuery(BaseModel):
    inputs: PersonalInputs
    prices: Optional[Prices] = None
    combine: list[str] = []      # action ids to evaluate together


@router.post("/actions/rank")
def rank(q: RankQuery) -> dict:
    lib, _ = load_actions()
    prices = q.prices or _default_prices()
    ranked: list[RankedAction] = rank_actions(q.inputs, list(lib), prices, load_factors())
    combined = None
    if q.combine:
        chosen = [a for a in lib if a.id in q.combine]
        r = evaluate(q.inputs, chosen, prices, load_factors())
        naive = sum(x.co2_saved_kg_year for x in ranked if x.id in q.combine)
        combined = {"action_ids": [a.id for a in chosen], "co2_saved_kg_year": r["co2_kg_year"],
                    "rupees_saved_year": r["rupees_year"], "naive_sum_kg_year": naive}
    return {"ranked": [r.model_dump() for r in ranked], "top3": [r.id for r in ranked[:3]],
            "prices": prices.model_dump(), "combined": combined}
