"""Endpoints. LLM calls happen only when AI_ENABLED=1; every feature has a non-AI path."""
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import select

from app.ai import anomaly, bill_scan, iot
from app.ai.config import TEXT_CHAIN, VISION_CHAIN, ai_enabled
from app.ai.explain import explain
from app.api.campus import stored_campus
from app.auth import Principal, current_user
from app.data.loader import load_actions, load_catalog, load_factors
from app.db import MonthlyRecord, Profile, session
from app.engine.actions import Prices, rank_actions
from app.engine.personal import ElectricityInput, PersonalInputs

router = APIRouter(prefix="/api/ai")


def _profile(s, who: Principal) -> Profile:
    return s.get(Profile, who.profile_id)


@router.get("/status")
def status() -> dict:
    return {
        "enabled": ai_enabled(),
        "text_chain": [{"name": p.name, "model": p.model, "configured": p.configured} for p in TEXT_CHAIN],
        "vision_chain": [{"name": p.name, "model": p.model, "configured": p.configured} for p in VISION_CHAIN],
        "note": "Keys are read from the environment and never returned. The AI never produces an emissions figure.",
    }


class ExplainBody(BaseModel):
    action_id: str
    inputs: Optional[PersonalInputs] = None
    prices: Optional[Prices] = None


@router.post("/explain")
def explain_action(body: ExplainBody, who: Principal = Depends(current_user)) -> dict:
    lib, raw = load_actions()
    prices = body.prices or Prices(tariff_inr_per_kwh=raw["tariff_inr_per_kwh"]["value"], lpg_inr_per_kg=raw["lpg_inr_per_kg"]["value"])
    inputs = body.inputs
    if inputs is None:
        with session() as s:
            p = _profile(s, who)
            rec = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == p.id).order_by(MonthlyRecord.period.desc())).first()
            if rec is None:
                raise HTTPException(status_code=404, detail="add a month of data first")
            inputs = PersonalInputs.model_validate_json(rec.inputs_json)
    ranked = {r.id: r for r in rank_actions(inputs, list(lib), prices, load_factors())}
    if body.action_id not in ranked:
        raise HTTPException(status_code=404, detail="action does not apply to these inputs")
    return explain(ranked[body.action_id].model_dump()).model_dump()


class ScanBody(BaseModel):
    image_base64: Optional[str] = None
    mime_type: str = ""
    demo: bool = False


@router.post("/bill/scan")
def scan_bill(body: ScanBody) -> dict:
    if not body.demo and not ai_enabled():
        return {"status": "failed", "error": "Bill scan needs AI_ENABLED=1 and a Gemini or OpenRouter key. Try the demo bill or enter the bill by hand."}
    return bill_scan.scan(body.image_base64, body.mime_type, body.demo)


class ConfirmBody(BaseModel):
    period_start: date
    period_end: date
    kwh: float
    amount_inr: Optional[float] = None


@router.post("/bill/confirm")
def confirm_bill(body: ConfirmBody, who: Principal = Depends(current_user)) -> dict:
    """Human-confirmed fields → a MEASURED electricity record for the month the bill ends in."""
    issues = bill_scan.validate_fields(body.model_dump(mode="json"))
    if any(i.startswith(("Units", "Billing period dates")) for i in issues):
        raise HTTPException(status_code=422, detail=issues)
    period = body.period_end.strftime("%Y-%m")
    with session() as s:
        p = _profile(s, who)
        rec = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == p.id, MonthlyRecord.period == period)).first()
        inputs = PersonalInputs.model_validate_json(rec.inputs_json) if rec else PersonalInputs(period=period)
        inputs.electricity = ElectricityInput(kwh=body.kwh, provenance="measured", bill_amount_inr=body.amount_inr,
                                              source="bill scan")
        if rec is None:
            rec = MonthlyRecord(profile_id=p.id, period=period, inputs_json="", is_sample=p.is_sample)
        rec.inputs_json = inputs.model_dump_json()
        s.add(rec)
        s.commit()
    return {"saved_period": period, "kwh": body.kwh, "provenance": "measured", "warnings": issues}


@router.get("/anomaly")
def anomalies(source: str = "campus", who: Principal = Depends(current_user)) -> dict:
    if source == "campus":
        m = who.memberships.get("campus")
        if m is None:
            raise HTTPException(status_code=403, detail="Campus data is for verified campus members.")
        c, _ = stored_campus(m.doc_id)
        series = [(b.period, b.quantity) for b in c.electricity_bills]
    else:
        with session() as s:
            p = _profile(s, who)
            recs = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == p.id).order_by(MonthlyRecord.period)).all()
        series = [(r.period, PersonalInputs.model_validate_json(r.inputs_json).electricity.kwh) for r in recs
                  if PersonalInputs.model_validate_json(r.inputs_json).electricity]
    return {"source": source, "checks": [x.model_dump() for x in anomaly.check(series)],
            "note": "Statistics, not machine learning. Thresholds (±25% vs last year; robust z 3.5) are defaults."}


@router.get("/iot/catalog")
def iot_catalog() -> dict:
    return {"parts": list(iot.parts().values())}


@router.post("/iot/plan")
def iot_plan(plan: iot.SessionPlan, who: Principal = Depends(current_user)) -> dict:
    m = who.memberships.get("campus")
    if m is None:
        raise HTTPException(status_code=403, detail="The IoT planner uses campus data; join a campus first.")
    c, _ = stored_campus(m.doc_id)
    unknown = [i.part_id for i in plan.items if i.part_id not in iot.parts()]
    if unknown:
        raise HTTPException(status_code=422, detail=f"unknown parts: {unknown}")
    rows = iot.plan_session(plan, c, load_catalog(), load_factors(), c.on_date)
    bench = sum(r.kwh for r in rows if r.group == "bench")
    room = sum(r.kwh for r in rows if r.group == "room")
    return {"rows": [r.model_dump() for r in rows], "bench_kwh": bench, "room_kwh": room,
            "note": "Part wattages are assumed placeholders until measured."}
