from fastapi import APIRouter, Depends

from app.auth import Principal, current_user
from app.data.seed import clear_profile, seed_campus, seed_org, seed_personal, seed_transport
from app.db import session

router = APIRouter(prefix="/api/demo")


@router.post("/reset")
def reset(who: Principal = Depends(current_user)) -> dict:
    """Restore SAMPLE data the signed-in user is allowed to reset: their own personal data (the demo student's
    comes back as the sample), and the sample campus / organisation only for their administrators."""
    out: dict = {}
    if who.is_sample and who.email.startswith("student@"):
        out["personal_profile_id"] = seed_personal(reset=True)
    else:
        with session() as s:
            clear_profile(s, who.profile_id)
        out["personal_cleared"] = True
    cm, om = who.memberships.get("campus"), who.memberships.get("organization")
    if cm and cm.role == "admin" and cm.is_sample:
        out["campus_id"] = seed_campus(reset=True)
        seed_transport("campus", out["campus_id"], reset=True)
    if om and om.role == "admin" and om.is_sample:
        out["org_id"] = seed_org(reset=True)
        seed_transport("organization", out["org_id"], reset=True)
    return out
