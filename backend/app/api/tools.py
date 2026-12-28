"""The PDF electricity-bill reader and the road-distance lookup.

- Bill PDF: text layer first, OCR fallback (needs Tesseract). Only energy fields are read; names, addresses and account
  numbers never are. The file is not kept. The result joins the same review queue as the n8n email import, so nothing
  counts until the user confirms it.
- Route distance: OpenStreetMap (Nominatim + OSRM), or Google Routes if GOOGLE_MAPS_API_KEY is set. Driving distance;
  the user still chooses the mode. Only the two place names the user typed are sent.
"""
import hashlib
import json
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.ai.bill_scan import validate_fields
from app.auth import Principal, current_user
from app.integrations import route_distance
from app.api.ingest import gas_issues, queue_bill
from app.integrations.bill_pdf import MAX_BYTES, BillError, read_bill
from app.integrations.gas_pdf import read_gas_bill

router = APIRouter(prefix="/api/me")


@router.post("/bill/pdf")
async def bill_pdf(file: UploadFile = File(...), who: Principal = Depends(current_user)) -> dict:
    raw = await file.read(MAX_BYTES + 1)
    try:
        res = read_bill(raw)
    except BillError as e:
        raise HTTPException(status_code=e.status, detail=e.message)
    f = res["fields"]
    fields = {"period_start": f["period_start"] or "", "period_end": f["period_end"] or "", "kwh": f["kwh"], "amount_inr": f["amount_inr"]}
    issues = res["warnings"] + [c["detail"] for c in res["checks"] if c["ok"] is False]
    issues += [i for i in validate_fields(fields) if i not in issues]
    ref = "sha256:" + hashlib.sha256(raw).hexdigest()
    out = queue_bill(who.profile_id, "electricity", "pdf-upload", ref, f.get("tariff") or "", fields["period_start"],
                     fields["period_end"], f["kwh"], None, f["amount_inr"], issues)
    return {**out, "reading": res}


@router.post("/gas-bill/pdf")
async def gas_pdf(file: UploadFile = File(...), who: Principal = Depends(current_user)) -> dict:
    raw = await file.read(MAX_BYTES + 1)
    try:
        r = read_gas_bill(raw)
    except BillError as e:
        raise HTTPException(status_code=e.status, detail=e.message)
    issues = gas_issues(r["kind"], r["quantity"], r["period_end"]) + ["Read by a new gas-bill reader not yet tested on real bills: check every field."]
    out = queue_bill(who.profile_id, r["kind"], "pdf-upload", "sha256:" + hashlib.sha256(raw).hexdigest(), r["supplier"],
                     r["period_start"], r["period_end"], None, r["quantity"], r["amount_inr"], issues)
    return {**out, "reading": r}


PORTAL = Path(__file__).resolve().parents[1] / "data" / "portal_demo.json"


@router.get("/portal/demo")
def portal_demo(kind: str = "electricity", who: Principal = Depends(current_user)) -> dict:
    d = json.loads(PORTAL.read_text(encoding="utf-8"))
    if kind not in ("electricity", "lpg", "png"):
        raise HTTPException(status_code=422, detail="kind must be electricity, lpg or png")
    return {"kind": kind, "simulated": True, "note": d["_note"], **d[kind]}


class PortalPick(BaseModel):
    kind: str = Field(pattern="^(electricity|lpg|png)$")
    index: int = Field(ge=0)


@router.post("/portal/demo/import")
def portal_import(b: PortalPick, who: Principal = Depends(current_user)) -> dict:
    d = json.loads(PORTAL.read_text(encoding="utf-8"))[b.kind]
    if b.index >= len(d["bills"]):
        raise HTTPException(status_code=404, detail="no such bill")
    x = d["bills"][b.index]
    ref = f"portal-demo:{b.kind}:{x['period_end']}"
    issues = ["Simulated demo bill, not real data."]
    if b.kind == "electricity":
        return queue_bill(who.profile_id, "electricity", "portal-demo", ref, d["provider"], x["period_start"], x["period_end"],
                          x["quantity"], None, x["amount_inr"], issues)
    return queue_bill(who.profile_id, b.kind, "portal-demo", ref, d["provider"], x["period_start"], x["period_end"],
                      None, x["quantity"], x["amount_inr"], issues)


class RouteQuery(BaseModel):
    origin: str = Field(min_length=2, max_length=300)
    destination: str = Field(min_length=2, max_length=300)
    origin_lat: Optional[float] = Field(default=None, ge=-90, le=90)
    origin_lon: Optional[float] = Field(default=None, ge=-180, le=180)
    destination_lat: Optional[float] = Field(default=None, ge=-90, le=90)
    destination_lon: Optional[float] = Field(default=None, ge=-180, le=180)


@router.post("/route-distance")
async def route(q: RouteQuery, who: Principal = Depends(current_user)) -> dict:
    a = (q.origin_lat, q.origin_lon) if q.origin_lat is not None and q.origin_lon is not None else None
    b = (q.destination_lat, q.destination_lon) if q.destination_lat is not None and q.destination_lon is not None else None
    try:
        return await route_distance.compute(q.origin.strip(), q.destination.strip(), a, b)
    except route_distance.RouteError as e:
        raise HTTPException(status_code=e.status, detail=e.message)


@router.get("/places/search")
async def place_search(q: str, who: Principal = Depends(current_user)) -> dict:
    """Address suggestions for the user's saved places (OpenStreetMap). Only the typed text is sent."""
    if len(q.strip()) < 3:
        raise HTTPException(status_code=422, detail="Type at least 3 characters of the address.")
    try:
        return {"results": await route_distance.search(q.strip()[:200])}
    except route_distance.RouteError as e:
        raise HTTPException(status_code=e.status, detail=e.message)
