from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import select

from app.auth import Principal, current_user
from app.data.loader import load_factors
from app.db import MonthlyRecord, Profile, session
from app.engine.personal import Footprint, PersonalInputs, personal_footprint

router = APIRouter(prefix="/api/personal")


@router.post("/calculate", response_model=Footprint)
def calculate(inputs: PersonalInputs) -> Footprint:
    try:
        return personal_footprint(inputs, load_factors())
    except (KeyError, ValueError, StopIteration) as e:
        raise HTTPException(status_code=422, detail=f"cannot calculate: {e}")


@router.get("/sample")
def sample(who: Principal = Depends(current_user)) -> dict:
    """The signed-in user's own months (the demo student's are the SAMPLE months)."""
    with session() as s:
        p = s.get(Profile, who.profile_id)
        recs = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == p.id).order_by(MonthlyRecord.period)).all()
        return {
            "profile": {"id": p.id, "name": p.name, "is_sample": p.is_sample},
            "records": [{"period": r.period, "is_sample": r.is_sample,
                         "inputs": PersonalInputs.model_validate_json(r.inputs_json).model_dump()} for r in recs],
        }
