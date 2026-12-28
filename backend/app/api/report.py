"""Report bundle, CSV export and the methodology page data (generated from factors.json)."""
import csv
import io
import json

from typing import Optional

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlmodel import select

from app.api.campus import stored_campus
from app.auth import Principal, current_user
from app.data.loader import (ACTIONS_PATH, APPLIANCES_PATH, CAMPUS_ACTIONS_PATH, load_actions, load_campus_actions,
                             load_catalog, load_factors)
from app.db import MonthlyRecord, Profile, session
from app.engine.actions import Prices, rank_actions
from app.engine.campus import campus_predict
from app.engine.emission import EmissionLine
from app.engine.personal import PersonalInputs, personal_footprint
from app.engine.org import BOUNDARY_CAVEAT, compare_periods, org_footprint, track_target
from app.engine.planner import plan_target
from app.engine.uncertainty import FACTOR_BAND, INPUT_BAND

router = APIRouter(prefix="/api")


def _latest_personal(profile_id: int) -> Optional[PersonalInputs]:
    with session() as s:
        rec = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == profile_id).order_by(MonthlyRecord.period.desc())).first()
        return PersonalInputs.model_validate_json(rec.inputs_json) if rec else None


def _placeholders() -> list[dict]:
    """Every unverified number outside factors.json, read from the data files so the list never goes stale."""
    out = []
    raw = json.loads(ACTIONS_PATH.read_text(encoding="utf-8"))
    for k, v in raw["prices"].items():
        out.append({"group": "Personal prices", "name": k, "value": v["value"], "note": v["note"]})
    for a in raw["actions"]:
        for x in a.get("assumptions", []):
            out.append({"group": f"Personal action: {a['label']}", "name": x["name"], "value": f"{x['value']} {x['unit']}", "note": x["note"]})
    for a in json.loads(APPLIANCES_PATH.read_text(encoding="utf-8"))["appliances"]:
        duty = f", duty cycle {a['duty_cycle']}" if a.get("duty_cycle") else ""
        out.append({"group": "Appliance catalog", "name": a["label"], "value": f"{a['watts']} W{duty}", "note": a["note"]})
    craw = json.loads(CAMPUS_ACTIONS_PATH.read_text(encoding="utf-8"))
    out.append({"group": "Campus prices", "name": "tariff_inr_per_kwh", "value": craw["tariff_inr_per_kwh"]["value"], "note": craw["tariff_inr_per_kwh"]["note"]})
    for a in craw["actions"]:
        for x in a.get("assumptions", []):
            out.append({"group": f"Campus action: {a['label']}", "name": x["name"], "value": f"{x['value']} {x['unit']}", "note": x["note"]})
    return out


CAVEATS = [
    "All emission factors are CO2 (or CO2e where the source says so) per unit of activity; every number links to its source and year.",
    "Grid electricity uses the CEA all-India weighted average for the record's financial year; records after the latest published year use the latest (FY 2025-26) and say so.",
    "Green open-access / green-tariff electricity counts as zero (CEA v20 section 6.2).",
    "Per vehicle-km factors are divided by the number of people sharing; bus and metro factors are already per passenger-km. A cab's empty km between rides are not counted.",
    "Ranges are ILLUSTRATIVE: each line takes the larger of its input band and its factor band; the total combines lines as a root-sum-of-squares, which assumes their errors are independent.",
    "Unverified factors (metro, waste) are included in totals but shown separately and can be switched off.",
    "Metro is a life-cycle figure (includes construction), unlike the other operation-only factors.",
    "Action savings are recomputed together, never added one by one. ₹ per tonne uses no discount rate.",
    "Campus kWh = count × watts × hours/day × days/year × duty cycle ÷ 1000. Catalog wattages are assumed until measured.",
    "Monthly bill checks spread the predicted year evenly over 12 months.",
    "No emissions figure is produced by an AI model; all arithmetic is done by the deterministic engine.",
    "Organization mode: " + BOUNDARY_CAVEAT,
    "Organization mode: company vehicles logged by km use the per-km factor but are tagged scope 1 (the organisation runs them). "
    "Commuting = headcount × mode share × average one-way km × 2 × working days, labelled assumed unless entered. "
    "A facility linked to a campus uses the campus prediction, pro-rated by months ÷ 12.",
]


@router.get("/methodology")
def methodology() -> dict:
    return {
        "factors": [f.model_dump(by_alias=True, mode="json") for f in load_factors()],
        "input_bands": INPUT_BAND, "factor_bands": FACTOR_BAND,
        "scopes": {1: "Fuel burned on site or in vehicles we run (diesel generator, LPG).",
                   2: "Electricity bought from the grid.",
                   3: "Everything else: commuting in vehicles we do not run, waste."},
        "caveats": CAVEATS,
        "placeholders": _placeholders(),
    }


@router.get("/report")
def report(target_pct: float = 0.2, who: Principal = Depends(current_user)) -> dict:
    """Only the sections the signed-in user may see: their own personal data, and campus / organisation if a member."""
    factors, catalog = load_factors(), load_catalog()
    out: dict = {"is_sample": False, "campus": None, "plan": None, "personal": None, "organization": None}
    cm = who.memberships.get("campus")
    if cm:
        campus, is_sample = stored_campus(cm.doc_id)
        pred = campus_predict(campus, catalog, factors)
        lib, tariff = load_campus_actions()
        out["is_sample"] = is_sample
        out["campus"] = {"name": campus.name, "year_label": campus.year_label, "kwh": pred.kwh, "summary": pred.summary.model_dump(),
                         "by_scope": pred.by_scope,
                         "rooms": [{"name": r.name, "type": r.type, "kwh": r.kwh, "kg": r.kg, "low": r.low, "high": r.high} for r in pred.rooms],
                         "site_lines": [l.model_dump() for l in pred.site_lines]}
        out["plan"] = plan_target(campus, target_pct, list(lib), tariff, catalog, factors).model_dump()
    personal = _latest_personal(who.profile_id)
    if personal:
        fp = personal_footprint(personal, factors)
        plib, prices = load_actions()
        ranked = rank_actions(personal, list(plib), Prices(tariff_inr_per_kwh=prices["tariff_inr_per_kwh"]["value"],
                                                           lpg_inr_per_kg=prices["lpg_inr_per_kg"]["value"]), factors)
        out["personal"] = {"period": fp.period, "all": fp.all.model_dump(), "verified_only": fp.verified_only.model_dump(),
                           "unverified_kg": fp.unverified_kg, "lines": [l.model_dump() for l in fp.lines],
                           "top_actions": [a.model_dump() for a in ranked[:3]], "is_sample": who.is_sample}
    if "organization" in who.memberships:
        out["organization"] = _org_section()
        out["is_sample"] = out["is_sample"] or out["organization"]["is_sample"]
    return {
        **out,
        "placeholders": _placeholders(),
        "caveats": CAVEATS,
    }


def _org_section() -> dict:
    from app.api.org import campus_predictions, stored_org
    org, is_sample = stored_org()
    cps = campus_predictions()
    fp = org_footprint(org, org.target.current, load_factors(), cps)
    cmp = compare_periods(org, org.target.baseline, org.target.current, load_factors(), cps)
    return {"name": org.name, "is_sample": is_sample, "period": fp.period.model_dump(), "summary": fp.summary.model_dump(),
            "by_scope": fp.by_scope, "by_facility": [t.model_dump() for t in fp.by_facility],
            "target": track_target(cmp.a_kg, cmp.b_kg, org.target.target_pct).model_dump(), "caveat": BOUNDARY_CAVEAT}


COLUMNS = ["mode", "facility", "period", "group", "item", "kwh", "kg_co2e", "low_kg", "high_kg", "band_pct", "provenance",
           "factor_id", "factor_value", "factor_unit", "factor_quality", "scope", "source_url", "flags", "formula"]


def _row(mode: str, period: str, group: str, line: EmissionLine, kwh: float | None, facility: str = "") -> list:
    f = line.factor
    return [mode, facility, period, group, line.label, "" if kwh is None else round(kwh, 3), round(line.kg, 4), round(line.low, 4),
            round(line.high, 4), round(line.band * 100), line.provenance, f.id, f.value, f.unit, f.quality, line.scope,
            f.source_url, " ".join(line.flags), line.formula]


@router.get("/report.csv")
def report_csv(who: Principal = Depends(current_user)) -> StreamingResponse:
    factors = load_factors()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(COLUMNS)
    cm = who.memberships.get("campus")
    if cm:
        campus, _ = stored_campus(cm.doc_id)
        pred = campus_predict(campus, load_catalog(), factors)
        for r in pred.rooms:
            for l in r.loads:
                w.writerow(_row("campus", campus.year_label, r.name, l.line, l.kwh))
        for l in pred.site_lines:
            w.writerow(_row("campus", campus.year_label, "Site fuel (scope 1)", l, None))
    personal = _latest_personal(who.profile_id)
    if personal:
        fp = personal_footprint(personal, factors)
        for l in fp.lines:
            w.writerow(_row("personal", fp.period, l.category, l, None))
    if "organization" in who.memberships:
        from app.api.org import campus_predictions, stored_org
        org, _ = stored_org()
        names = {f.id: f.name for f in org.facilities}
        ofp = org_footprint(org, org.target.current, factors, campus_predictions())
        for ol in ofp.lines:
            w.writerow(_row("organization", ol.period, ol.line.category, ol.line,
                            None, facility=names[ol.facility_id]))
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=carbon-aura-report.csv"})
