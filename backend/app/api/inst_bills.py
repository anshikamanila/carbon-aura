"""Electricity bills for campuses and organisation facilities: the same ways in as personal mode (Gmail auto-sync via
n8n, bill PDF, typed in), with an administrator confirming each imported bill before it is written into the campus's
bill list or the facility's monthly record. Members can see the bills; only administrators can add or confirm them."""
import hashlib
import json
import time
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlmodel import select

from app.ai.bill_scan import validate_fields
from app.auth import MembershipOut, campus_admin, campus_member, org_admin, org_member
from app.db import CampusDoc, InstitutionBill, OrgDoc, session
from app.engine.campus import Campus, FuelLogEntry
from app.engine.org import FacilityMonth, Organization
from app.integrations.bill_pdf import MAX_BYTES, BillError, read_bill

router = APIRouter(prefix="/api")
LABEL = {"n8n-gmail": "email import (n8n)", "pdf-upload": "PDF bill", "manual": "typed in"}
Kind = Literal["campus", "organization"]


def _org(s, doc_id: int) -> tuple[OrgDoc, Organization]:
    d = s.get(OrgDoc, doc_id)
    return d, Organization.model_validate_json(d.org_json)


def _check_facility(kind: Kind, doc_id: int, facility_id: str) -> None:
    if kind != "organization":
        return
    with session() as s:
        _, org = _org(s, doc_id)
    if facility_id not in {f.id for f in org.facilities}:
        raise HTTPException(status_code=422, detail="Choose which facility this bill is for.")


def queue_institution_bill(kind: Kind, doc_id: int, facility_id: str, source: str, source_ref: str, provider: str,
                           period_start: str, period_end: str, kwh: Optional[float], amount: Optional[float], issues: list[str]) -> dict:
    with session() as s:
        mine = s.exec(select(InstitutionBill).where(InstitutionBill.owner_kind == kind, InstitutionBill.doc_id == doc_id,
                                                    InstitutionBill.status != "rejected")).all()
        dup = next((b for b in mine if (source_ref and b.source_ref == source_ref)
                    or (period_end and b.period_end == period_end and b.kwh == kwh and b.facility_id == facility_id)), None)
        if dup:
            return {"status": "duplicate", "id": dup.id, "message": "This bill was already imported; nothing changed."}
        b = InstitutionBill(owner_kind=kind, doc_id=doc_id, facility_id=facility_id, source=source, source_ref=source_ref,
                            provider=provider[:120], period_start=period_start, period_end=period_end, kwh=kwh, amount_inr=amount,
                            issues_json=json.dumps(issues), received_at=time.time())
        s.add(b)
        s.commit()
        s.refresh(b)
        return {"status": "pending_review", "id": b.id, "issues": issues,
                "message": "Saved for an administrator to confirm. It counts only after that."}


def _record(kind: Kind, doc_id: int, facility_id: str, period: str, kwh: float, replace: bool) -> None:
    """Write a confirmed monthly kWh into the campus bill list or the facility's month (measured)."""
    with session() as s:
        if kind == "campus":
            d = s.get(CampusDoc, doc_id)
            c = Campus.model_validate_json(d.campus_json)
            old = next((b for b in c.electricity_bills if b.period == period), None)
            if old and not replace:
                raise HTTPException(status_code=409, detail=f"{period} already has a bill of {old.quantity:g} kWh. Replace it?")
            c.electricity_bills = sorted([b for b in c.electricity_bills if b.period != period] + [FuelLogEntry(period=period, quantity=kwh)],
                                         key=lambda b: b.period)
            d.campus_json = c.model_dump_json()
        else:
            d, org = _org(s, doc_id)
            fac = next((f for f in org.facilities if f.id == facility_id), None)
            if fac is None:
                raise HTTPException(status_code=422, detail="Unknown facility.")
            month = next((m for m in fac.months if m.period == period), None)
            if month and month.electricity_kwh is not None and not replace:
                raise HTTPException(status_code=409, detail=f"{fac.name} already has {month.electricity_kwh:g} kWh for {period}. Replace it?")
            if month is None:
                month = FacilityMonth(period=period)
                fac.months = sorted(fac.months + [month], key=lambda m: m.period)
            month.electricity_kwh, month.electricity_provenance = kwh, "measured"
            d.org_json = org.model_dump_json()
        s.add(d)
        s.commit()


def _list(kind: Kind, m: MembershipOut) -> dict:
    with session() as s:
        pending = s.exec(select(InstitutionBill).where(InstitutionBill.owner_kind == kind, InstitutionBill.doc_id == m.doc_id,
                                                       InstitutionBill.status == "pending").order_by(InstitutionBill.received_at.desc())).all()
        if kind == "campus":
            c = Campus.model_validate_json(s.get(CampusDoc, m.doc_id).campus_json)
            recorded = [{"period": b.period, "kwh": b.quantity, "facility_id": "", "facility": c.name} for b in reversed(c.electricity_bills)]
            facilities = []
        else:
            _, org = _org(s, m.doc_id)
            recorded = sorted([{"period": mo.period, "kwh": mo.electricity_kwh, "facility_id": f.id, "facility": f.name}
                               for f in org.facilities for mo in f.months if mo.electricity_kwh is not None],
                              key=lambda r: (r["period"], r["facility"]), reverse=True)
            facilities = [{"id": f.id, "name": f.name, "linked_campus": bool(f.campus_id)} for f in org.facilities]
    return {"can_edit": m.role == "admin", "facilities": facilities, "recorded": recorded[:36],
            "pending": [{"id": b.id, "facility_id": b.facility_id, "source": b.source, "source_label": LABEL.get(b.source, b.source),
                         "provider": b.provider, "period_start": b.period_start, "period_end": b.period_end, "kwh": b.kwh,
                         "amount_inr": b.amount_inr, "issues": json.loads(b.issues_json), "received_at": b.received_at} for b in pending]}


async def _pdf(kind: Kind, m: MembershipOut, file: UploadFile, facility_id: str) -> dict:
    _check_facility(kind, m.doc_id, facility_id)
    raw = await file.read(MAX_BYTES + 1)
    try:
        res = read_bill(raw)
    except BillError as e:
        raise HTTPException(status_code=e.status, detail=e.message)
    f = res["fields"]
    fields = {"period_start": f["period_start"] or "", "period_end": f["period_end"] or "", "kwh": f["kwh"], "amount_inr": f["amount_inr"]}
    issues = res["warnings"] + [c["detail"] for c in res["checks"] if c["ok"] is False]
    issues += [i for i in validate_fields(fields) if i not in issues and not i.startswith("Units")]
    out = queue_institution_bill(kind, m.doc_id, facility_id, "pdf-upload", "sha256:" + hashlib.sha256(raw).hexdigest(),
                                 f.get("tariff") or "", fields["period_start"], fields["period_end"], f["kwh"], f["amount_inr"], issues)
    return {**out, "reading": res}


class Manual(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    kwh: float = Field(gt=0, le=100_000_000)
    facility_id: str = ""
    replace: bool = False


class Confirm(BaseModel):
    period_end: date
    kwh: float = Field(gt=0, le=100_000_000)
    facility_id: str = ""
    replace: bool = False


def _confirm(kind: Kind, m: MembershipOut, bill_id: int, c: Confirm) -> dict:
    with session() as s:
        b = s.get(InstitutionBill, bill_id)
        if b is None or b.owner_kind != kind or b.doc_id != m.doc_id:
            raise HTTPException(status_code=404, detail="bill not found")
        if b.status != "pending":
            raise HTTPException(status_code=409, detail=f"already {b.status}")
    fac = c.facility_id or b.facility_id
    _check_facility(kind, m.doc_id, fac)
    period = c.period_end.strftime("%Y-%m")
    _record(kind, m.doc_id, fac, period, c.kwh, c.replace)
    with session() as s:
        b = s.get(InstitutionBill, bill_id)
        b.status, b.decided_at, b.kwh, b.period_end, b.facility_id = "confirmed", time.time(), c.kwh, c.period_end.isoformat(), fac
        s.add(b)
        s.commit()
    return {"saved_period": period, "kwh": c.kwh, "provenance": "measured"}


def _reject(kind: Kind, m: MembershipOut, bill_id: int) -> dict:
    with session() as s:
        b = s.get(InstitutionBill, bill_id)
        if b is None or b.owner_kind != kind or b.doc_id != m.doc_id or b.status != "pending":
            raise HTTPException(status_code=404, detail="bill not found")
        b.status, b.decided_at = "rejected", time.time()
        s.add(b)
        s.commit()
    return {"rejected": bill_id}


# --- campus ---
@router.get("/campus/bills")
def campus_bills(m: MembershipOut = Depends(campus_member)) -> dict:
    return _list("campus", m)


@router.post("/campus/bills/pdf")
async def campus_pdf(file: UploadFile = File(...), m: MembershipOut = Depends(campus_admin)) -> dict:
    return await _pdf("campus", m, file, "")


@router.post("/campus/bills/manual")
def campus_manual(b: Manual, m: MembershipOut = Depends(campus_admin)) -> dict:
    _record("campus", m.doc_id, "", b.period, b.kwh, b.replace)
    return {"saved_period": b.period}


@router.post("/campus/bills/imports/{bill_id}/confirm")
def campus_confirm(bill_id: int, c: Confirm, m: MembershipOut = Depends(campus_admin)) -> dict:
    return _confirm("campus", m, bill_id, c)


@router.post("/campus/bills/imports/{bill_id}/reject")
def campus_reject(bill_id: int, m: MembershipOut = Depends(campus_admin)) -> dict:
    return _reject("campus", m, bill_id)


# --- organisation ---
@router.get("/org/bills")
def org_bills(m: MembershipOut = Depends(org_member)) -> dict:
    return _list("organization", m)


@router.post("/org/bills/pdf")
async def org_pdf(file: UploadFile = File(...), facility_id: str = Form(...), m: MembershipOut = Depends(org_admin)) -> dict:
    return await _pdf("organization", m, file, facility_id)


@router.post("/org/bills/manual")
def org_manual(b: Manual, m: MembershipOut = Depends(org_admin)) -> dict:
    _check_facility("organization", m.doc_id, b.facility_id)
    _record("organization", m.doc_id, b.facility_id, b.period, b.kwh, b.replace)
    return {"saved_period": b.period}


@router.post("/org/bills/imports/{bill_id}/confirm")
def org_confirm(bill_id: int, c: Confirm, m: MembershipOut = Depends(org_admin)) -> dict:
    return _confirm("organization", m, bill_id, c)


@router.post("/org/bills/imports/{bill_id}/reject")
def org_reject(bill_id: int, m: MembershipOut = Depends(org_admin)) -> dict:
    return _reject("organization", m, bill_id)
