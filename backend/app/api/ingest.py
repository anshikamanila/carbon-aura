"""Email bill import: an automation (an n8n Gmail → Gemini workflow) posts the extracted fields here.

- Auth: a per-user integration token (`Authorization: Bearer cl_...`), created in Settings, stored as a SHA-256.
- Nothing reaches the footprint automatically. Each bill lands in a review queue; the user confirms (optionally
  correcting the fields) and only then is it saved as a MEASURED electricity reading, like Bill scan.
- Only the extracted fields are sent. The PDF never reaches Carbon Aura.
- The same Gmail message twice, or a bill matching one already queued/confirmed, is reported as a duplicate.
"""
import hashlib
import json
import re
import secrets
import time
from datetime import date
from typing import Any, Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import select

from app.ai.bill_scan import validate_fields
from app.auth import Principal, current_user
from app.db import ImportedBill, IngestToken, MonthlyRecord, PngReading, User, session
from app.engine.personal import ElectricityInput, FuelInput, PersonalInputs

router = APIRouter(prefix="/api")
SOURCE_LABEL = {"n8n-gmail": "email import (n8n)", "pdf-upload": "PDF bill", "portal-demo": "demo portal (simulated)"}
UNIT = {"electricity": "kWh", "lpg": "kg", "png": "SCM"}


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _num(x: Any) -> Optional[float]:
    """'1,234.5', '₹ 980', 412 → float; anything else → None (never guessed)."""
    if x is None or isinstance(x, bool):
        return None
    if isinstance(x, (int, float)):
        return float(x)
    s = re.sub(r"[^\d.\-]", "", str(x))
    try:
        return float(s) if s not in ("", ".", "-") else None
    except ValueError:
        return None


def _day(x: Any) -> str:
    try:
        return date.fromisoformat(str(x)[:10]).isoformat()
    except ValueError:
        return ""


# ---------- token management (signed-in user) ----------

@router.get("/me/integrations")
def integration_status(who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        tok = s.exec(select(IngestToken).where(IngestToken.user_id == who.user_id)).first()
        pending = len(s.exec(select(ImportedBill).where(ImportedBill.profile_id == who.profile_id,
                                                        ImportedBill.status == "pending")).all())
    return {"connected": tok is not None, "created_at": tok.created_at if tok else None,
            "last_used_at": tok.last_used_at if tok else None, "pending": pending,
            "endpoint": "/api/ingest/electricity-bill"}


@router.post("/me/integrations/token")
def create_token(who: Principal = Depends(current_user)) -> dict:
    """Create (or replace) the user's integration token. The raw token is returned only this once."""
    raw = "cl_" + secrets.token_urlsafe(32)
    with session() as s:
        for old in s.exec(select(IngestToken).where(IngestToken.user_id == who.user_id)):
            s.delete(old)
        s.add(IngestToken(user_id=who.user_id, token_hash=_hash(raw), created_at=time.time()))
        s.commit()
    return {"token": raw, "note": "Copy it now; it is not shown again. Creating a new one disconnects the old one."}


@router.delete("/me/integrations/token")
def revoke_token(who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        for old in s.exec(select(IngestToken).where(IngestToken.user_id == who.user_id)):
            s.delete(old)
        s.commit()
    return {"revoked": True}


# ---------- the automation's endpoint ----------

class BillIn(BaseModel):
    """The workflow's fields (Gemini prompt keys), plus where the bill came from. Values may be strings or null."""
    provider: Optional[Any] = None
    billing_period_start: Optional[Any] = None
    billing_period_end: Optional[Any] = None
    consumption_kwh: Optional[Any] = None
    bill_amount: Optional[Any] = None
    source: str = Field(default="n8n-gmail", max_length=40)
    source_ref: str = Field(default="", max_length=200)      # Gmail message id
    scope: str = Field(default="personal", pattern="^(personal|campus|organization)$")   # whose bill it is
    facility_id: str = Field(default="", max_length=60)      # organisation bills: which facility


def _token_user(authorization: Optional[str]) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Send 'Authorization: Bearer <Carbon Aura integration token>'.")
    with session() as s:
        tok = s.exec(select(IngestToken).where(IngestToken.token_hash == _hash(authorization[7:].strip()))).first()
        if tok is None:
            raise HTTPException(status_code=401, detail="Unknown or revoked integration token. Create a new one in Settings.")
        tok.last_used_at = time.time()
        s.add(tok)
        s.commit()
        return s.get(User, tok.user_id)


@router.post("/ingest/electricity-bill")
def ingest_bill(body: BillIn, authorization: Optional[str] = Header(default=None)) -> dict:
    user = _token_user(authorization)
    fields = {"period_start": _day(body.billing_period_start), "period_end": _day(body.billing_period_end),
              "kwh": _num(body.consumption_kwh), "amount_inr": _num(body.bill_amount)}
    if fields["kwh"] is None and not fields["period_end"]:
        raise HTTPException(status_code=422, detail="No kWh and no billing period end date: nothing to import.")
    issues = validate_fields(fields)
    if body.scope != "personal":
        # A campus / organisation bill: the token's owner must be that institution's administrator.
        from app.api.inst_bills import _check_facility, queue_institution_bill
        from app.auth import _principal
        with session() as s:
            m = _principal(s, user).memberships.get(body.scope)
        if m is None or m.role != "admin":
            raise HTTPException(status_code=403, detail=f"This token's owner is not a {body.scope} administrator.")
        _check_facility(body.scope, m.doc_id, body.facility_id)
        return queue_institution_bill(body.scope, m.doc_id, body.facility_id, body.source, body.source_ref, str(body.provider or ""),
                                      fields["period_start"], fields["period_end"], fields["kwh"], fields["amount_inr"], issues)
    return queue_bill(user.profile_id, "electricity", body.source, body.source_ref, str(body.provider or ""),
                      fields["period_start"], fields["period_end"], fields["kwh"], None, fields["amount_inr"], issues)


def gas_issues(kind: str, qty: Optional[float], day: str) -> list[str]:
    """Plausibility checks for gas imports (placeholders, docs/UNVERIFIED.md). Questions for the user, not errors."""
    out = []
    if qty is None:
        out.append(f"{'LPG weight (kg)' if kind == 'lpg' else 'Gas used (SCM)'} is missing.")
    elif kind == "lpg" and not 1 <= qty <= 50:
        out.append(f"{qty:g} kg is unusual for one LPG refill.")
    elif kind == "png" and not 1 <= qty <= 500:
        out.append(f"{qty:g} SCM is outside 1–500 SCM for a home bill.")
    if not day:
        out.append("The date is missing or unreadable.")
    return out


def queue_bill(profile_id: int, kind: str, source: str, source_ref: str, provider: str, period_start: str, period_end: str,
               kwh: Optional[float], quantity: Optional[float], amount: Optional[float], issues: list[str]) -> dict:
    """Add one bill to the user's review queue unless it is a duplicate (same reference, or same kind + end date + amount used)."""
    with session() as s:
        mine = s.exec(select(ImportedBill).where(ImportedBill.profile_id == profile_id, ImportedBill.status != "rejected")).all()
        used = kwh if kind == "electricity" else quantity
        dup = next((b for b in mine if (source_ref and b.source_ref == source_ref)
                    or (period_end and b.kind == kind and b.period_end == period_end
                        and (b.kwh if kind == "electricity" else b.quantity) == used)), None)
        if dup:
            return {"status": "duplicate", "id": dup.id, "message": "This bill was already imported; nothing changed."}
        b = ImportedBill(profile_id=profile_id, kind=kind, source=source, source_ref=source_ref, provider=provider[:120],
                         period_start=period_start, period_end=period_end, kwh=kwh, quantity=quantity, amount_inr=amount,
                         issues_json=json.dumps(issues), received_at=time.time())
        s.add(b)
        s.commit()
        s.refresh(b)
        return {"status": "pending_review", "id": b.id, "issues": issues,
                "message": "Saved for review. It is added to the footprint only after the user confirms it in Carbon Aura."}


class GasIn(BaseModel):
    """A gas bill from an automation: an LPG refill (kg, delivery date) or a PNG bill (SCM, billing period)."""
    kind: str = Field(pattern="^(lpg|png)$")
    provider: Optional[Any] = None
    date: Optional[Any] = None                    # LPG delivery / invoice date
    billing_period_start: Optional[Any] = None    # PNG
    billing_period_end: Optional[Any] = None
    quantity: Optional[Any] = None                # kg (LPG) or SCM (PNG)
    bill_amount: Optional[Any] = None
    source: str = Field(default="n8n-gmail", max_length=40)
    source_ref: str = Field(default="", max_length=200)


@router.post("/ingest/gas-bill")
def ingest_gas(body: GasIn, authorization: Optional[str] = Header(default=None)) -> dict:
    user = _token_user(authorization)
    qty, end = _num(body.quantity), _day(body.billing_period_end or body.date)
    if qty is None and not end:
        raise HTTPException(status_code=422, detail="No quantity and no date: nothing to import.")
    return queue_bill(user.profile_id, body.kind, body.source, body.source_ref, str(body.provider or ""),
                      _day(body.billing_period_start), end, None, qty, _num(body.bill_amount), gas_issues(body.kind, qty, end))


def _out(b: ImportedBill) -> dict:
    return {"id": b.id, "kind": b.kind, "unit": UNIT.get(b.kind, ""), "source": b.source, "source_label": SOURCE_LABEL.get(b.source, b.source),
            "provider": b.provider, "period_start": b.period_start, "period_end": b.period_end, "kwh": b.kwh, "quantity": b.quantity,
            "amount_inr": b.amount_inr, "issues": json.loads(b.issues_json), "status": b.status, "received_at": b.received_at}


@router.get("/me/imports")
def list_imports(status: str = "pending", kind: Optional[str] = None, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        q = select(ImportedBill).where(ImportedBill.profile_id == who.profile_id, ImportedBill.status == status)
        if kind:
            q = q.where(ImportedBill.kind == kind)
        rows = s.exec(q.order_by(ImportedBill.received_at.desc())).all()
    return {"imports": [_out(b) for b in rows]}


class ConfirmIn(BaseModel):
    period_start: Optional[date] = None
    period_end: date                               # LPG: the delivery date
    kwh: Optional[float] = Field(default=None, gt=0)
    quantity: Optional[float] = Field(default=None, gt=0)
    amount_inr: Optional[float] = Field(default=None, ge=0)
    replace: bool = False


def _mine(s, who: Principal, import_id: int) -> ImportedBill:
    b = s.get(ImportedBill, import_id)
    if b is None or b.profile_id != who.profile_id:
        raise HTTPException(status_code=404, detail="import not found")
    if b.status != "pending":
        raise HTTPException(status_code=409, detail=f"already {b.status}")
    return b


def _month(s, pid: int, period: str):
    rec = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == pid, MonthlyRecord.period == period)).first()
    return rec, (PersonalInputs.model_validate_json(rec.inputs_json) if rec else PersonalInputs(period=period))


@router.post("/me/imports/{import_id}/confirm")
def confirm_import(import_id: int, c: ConfirmIn, who: Principal = Depends(current_user)) -> dict:
    period = c.period_end.strftime("%Y-%m")
    with session() as s:
        b = _mine(s, who, import_id)
        kind, label = b.kind, SOURCE_LABEL.get(b.source, b.source)
        rec, inputs = _month(s, who.profile_id, period)
        if b.kind == "electricity":
            if c.kwh is None or c.period_start is None:
                raise HTTPException(status_code=422, detail=["Units (kWh) and both billing dates are needed."])
            issues = validate_fields({"period_start": c.period_start.isoformat(), "period_end": c.period_end.isoformat(),
                                      "kwh": c.kwh, "amount_inr": c.amount_inr})
            if any(i.startswith(("Units", "Billing period dates")) for i in issues):
                raise HTTPException(status_code=422, detail=issues)
            if inputs.electricity and not c.replace:
                raise HTTPException(status_code=409, detail=f"{period} already has {inputs.electricity.kwh:g} kWh "
                                                            f"({inputs.electricity.provenance}). Replace it?")
            inputs.electricity = ElectricityInput(kwh=c.kwh, provenance="measured", bill_amount_inr=c.amount_inr, source=label)
            saved = {"kwh": c.kwh}
        else:
            if c.quantity is None:
                raise HTTPException(status_code=422, detail=["The quantity is needed."])
            issues = gas_issues(b.kind, c.quantity, c.period_end.isoformat())
            if b.kind == "lpg":
                fid = f"lpg-refill-{c.period_end.isoformat()}"
                if any(f.id == fid for f in inputs.fuels) and not c.replace:
                    raise HTTPException(status_code=409, detail=f"A refill on {c.period_end.isoformat()} is already recorded. Replace it?")
                inputs.fuels = [f for f in inputs.fuels if f.id != fid] + [FuelInput(id=fid, factor_id="fuel_lpg", quantity=c.quantity, provenance="measured")]
            else:
                if any(f.id == "png" for f in inputs.fuels) and not c.replace:
                    raise HTTPException(status_code=409, detail=f"{period} already has a PNG reading. Replace it?")
                inputs.fuels = [f for f in inputs.fuels if f.id != "png"] + [FuelInput(id="png", factor_id="fuel_png", quantity=c.quantity, provenance="measured")]
                row = s.exec(select(PngReading).where(PngReading.profile_id == who.profile_id, PngReading.period == period)).first() \
                    or PngReading(profile_id=who.profile_id, period=period, scm=0)
                row.scm, row.provenance = c.quantity, "measured"
                s.add(row)
            saved = {"quantity": c.quantity, "unit": UNIT[b.kind]}
        if rec is None:
            rec = MonthlyRecord(profile_id=who.profile_id, period=period, inputs_json="", is_sample=False)
        rec.inputs_json = inputs.model_dump_json()
        b.status, b.decided_at = "confirmed", time.time()
        b.period_start = c.period_start.isoformat() if c.period_start else b.period_start
        b.period_end, b.kwh, b.quantity, b.amount_inr = c.period_end.isoformat(), c.kwh, c.quantity, c.amount_inr
        s.add(rec)
        s.add(b)
        s.commit()
    return {"saved_period": period, "kind": kind, **saved, "provenance": "measured", "warnings": issues}


@router.post("/me/imports/{import_id}/reject")
def reject_import(import_id: int, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        b = _mine(s, who, import_id)
        b.status, b.decided_at = "rejected", time.time()
        s.add(b)
        s.commit()
    return {"rejected": import_id}



class PdfIn(BaseModel):
    """For the n8n workflow without Gemini: the PDF itself, read by Carbon Aura's own reader and then discarded."""
    pdf_base64: str = Field(min_length=100, max_length=7_000_000)
    kind: str = Field(default="auto", pattern="^(auto|electricity|gas)$")
    source_ref: str = Field(default="", max_length=200)
    scope: str = Field(default="personal", pattern="^(personal|campus|organization)$")
    facility_id: str = Field(default="", max_length=60)


@router.post("/ingest/bill-pdf")
def ingest_pdf(body: PdfIn, authorization: Optional[str] = Header(default=None)) -> dict:
    """The bill never leaves Carbon Aura: n8n hands over the attachment, our reader extracts the fields (no AI), and the
    file is dropped. Electricity is tried first (kind=auto), then LPG / PNG."""
    import base64
    import binascii
    from app.integrations.bill_pdf import BillError, read_bill
    from app.integrations.gas_pdf import read_gas_bill
    user = _token_user(authorization)
    try:
        raw = base64.b64decode(body.pdf_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=422, detail="pdf_base64 is not valid base64.")
    ref = body.source_ref or "sha256:" + hashlib.sha256(raw).hexdigest()
    errors = []
    if body.kind in ("auto", "electricity"):
        try:
            res = read_bill(raw)
            f = res["fields"]
            fields = {"period_start": f["period_start"] or "", "period_end": f["period_end"] or "", "kwh": f["kwh"], "amount_inr": f["amount_inr"]}
            issues = res["warnings"] + [c["detail"] for c in res["checks"] if c["ok"] is False]
            issues += [i for i in validate_fields(fields) if i not in issues]
            if body.scope != "personal":
                from app.api.inst_bills import _check_facility, queue_institution_bill
                from app.auth import _principal
                with session() as s:
                    m = _principal(s, user).memberships.get(body.scope)
                if m is None or m.role != "admin":
                    raise HTTPException(status_code=403, detail=f"This token's owner is not a {body.scope} administrator.")
                _check_facility(body.scope, m.doc_id, body.facility_id)
                return queue_institution_bill(body.scope, m.doc_id, body.facility_id, "n8n-gmail", ref, f.get("tariff") or "",
                                              fields["period_start"], fields["period_end"], f["kwh"], f["amount_inr"], issues)
            return queue_bill(user.profile_id, "electricity", "n8n-gmail", ref, f.get("tariff") or "", fields["period_start"],
                              fields["period_end"], f["kwh"], None, f["amount_inr"], issues)
        except BillError as e:
            errors.append(e.message)
    if body.kind in ("auto", "gas") and body.scope == "personal":
        try:
            r = read_gas_bill(raw)
            return queue_bill(user.profile_id, r["kind"], "n8n-gmail", ref, r["supplier"], r["period_start"], r["period_end"], None,
                              r["quantity"], r["amount_inr"], gas_issues(r["kind"], r["quantity"], r["period_end"]))
        except BillError as e:
            errors.append(e.message)
    raise HTTPException(status_code=422, detail=" ".join(errors) or "Could not read this PDF.")
