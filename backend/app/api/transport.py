"""Bus / shuttle routes and aggregated commuting for campus and organisation members (admins edit)."""
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import select

from app.api.campus import stored_campus
from app.auth import MembershipOut, campus_admin, campus_member, org_admin, org_member
from app.data.loader import load_factors
from app.db import TransportDoc, session
from app.engine.transport import Transport, TransportChange, apply_transport, summary_of, transport_month

router = APIRouter(prefix="/api")
NOTE = ("Emissions come from fuel: the logged litres / kg / kWh when entered, otherwise vehicle-km and the fuel economy "
        "you entered. Commuting is aggregated (headcount × mode share × km), never individual journeys.")


def _load(kind: str, doc_id: int) -> Transport:
    with session() as s:
        d = s.exec(select(TransportDoc).where(TransportDoc.owner_kind == kind, TransportDoc.doc_id == doc_id)).first()
        return Transport.model_validate_json(d.transport_json) if d else Transport()


def _on(kind: str, doc_id: int) -> date:
    return stored_campus(doc_id)[0].on_date if kind == "campus" else date.today().replace(day=15)


def _view(kind: str, m: MembershipOut) -> dict:
    t = _load(kind, m.doc_id)
    res = transport_month(t, _on(kind, m.doc_id), load_factors())
    return {"transport": t.model_dump(), "result": res.model_dump(), "summary": summary_of(res).model_dump(),
            "can_edit": m.role == "admin", "note": NOTE}


def _save(kind: str, m: MembershipOut, t: Transport) -> dict:
    known = {f.id for f in load_factors()}
    if t.commute and any(md.factor_id not in known for md in t.commute.modes):
        raise HTTPException(status_code=422, detail="unknown factor in commute modes")
    with session() as s:
        d = s.exec(select(TransportDoc).where(TransportDoc.owner_kind == kind, TransportDoc.doc_id == m.doc_id)).first() \
            or TransportDoc(owner_kind=kind, doc_id=m.doc_id, transport_json="")
        d.transport_json = t.model_dump_json()
        s.add(d)
        s.commit()
    return _view(kind, m)


class CompareBody(BaseModel):
    changes: list[TransportChange]


def _compare(kind: str, m: MembershipOut, body: CompareBody) -> dict:
    t = _load(kind, m.doc_id)
    on, factors = _on(kind, m.doc_id), load_factors()
    try:
        scen = apply_transport(t, body.changes)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    a, b = transport_month(t, on, factors), transport_month(scen, on, factors)
    return {"baseline": a.model_dump(), "scenario": b.model_dump(), "saved_kg": a.total_kg - b.total_kg,
            "saved_pct": (a.total_kg - b.total_kg) / a.total_kg if a.total_kg else 0.0}


@router.get("/campus/transport")
def campus_transport(m: MembershipOut = Depends(campus_member)) -> dict:
    return _view("campus", m)


@router.put("/campus/transport")
def campus_transport_save(t: Transport, m: MembershipOut = Depends(campus_admin)) -> dict:
    return _save("campus", m, t)


@router.post("/campus/transport/compare")
def campus_transport_compare(body: CompareBody, m: MembershipOut = Depends(campus_member)) -> dict:
    return _compare("campus", m, body)


@router.get("/org/transport")
def org_transport(m: MembershipOut = Depends(org_member)) -> dict:
    out = _view("organization", m)
    out["note"] += (" Shuttle routes here are for route planning and are not yet added to the facility totals "
                    "(company vehicles in the facility fuel logs are).")
    return out


@router.put("/org/transport")
def org_transport_save(t: Transport, m: MembershipOut = Depends(org_admin)) -> dict:
    return _save("organization", m, t)


@router.post("/org/transport/compare")
def org_transport_compare(body: CompareBody, m: MembershipOut = Depends(org_member)) -> dict:
    return _compare("organization", m, body)
