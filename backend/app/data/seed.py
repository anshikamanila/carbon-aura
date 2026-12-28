"""Idempotent seeding of SAMPLE data. Runs at every startup (free hosts may wipe the disk)."""
import json
from pathlib import Path

from sqlmodel import select

from app.data.loader import sample_campus, sample_org
import os

from app.auth import hash_secret
from app.db import (ActionMarker, CampusDoc, CheckIn, DailyTarget, HomeProfile, ImportedBill, Institution, PointAdjustment, JourneyLog, Membership, MonthlyRecord, OrgDoc,
                    PngReading, Profile, RouteDoc, TransportDoc, User, session)
from app.engine.personal import PersonalInputs

SAMPLE_PERSONAL = Path(__file__).with_name("sample_personal.json")


def sample_inputs() -> tuple[str, list[PersonalInputs]]:
    raw = json.loads(SAMPLE_PERSONAL.read_text(encoding="utf-8"))
    records = []
    for m in raw["months"]:
        trips = [dict(t, provenance="entered") for t in raw["commute"]]
        cab = raw["cab"]
        trips.append(dict(cab, days_per_week=m["cab_days"], provenance="entered"))
        records.append(PersonalInputs.model_validate({
            "period": m["period"],
            "electricity": {"kwh": m["kwh"], "provenance": m["kwh_provenance"], "bill_amount_inr": m["bill_inr"]},
            "trips": trips,
            "fuels": [{"id": "lpg", "factor_id": "fuel_lpg", "quantity": m["lpg_kg"], "provenance": "entered"}],
            "waste": {"kg": m["waste_kg"], "provenance": "assumed"},
        }))
    return raw["profile"]["name"], records


def seed_personal(reset: bool = False) -> int:
    """Create the sample profile once. With reset=True, replace it. Returns the profile id."""
    name, records = sample_inputs()
    with session() as s:
        existing = s.exec(select(Profile).where(Profile.is_sample == True)).first()  # noqa: E712
        if existing and not reset:
            # Databases created before routes existed: add the sample routes once.
            if s.exec(select(HomeProfile).where(HomeProfile.profile_id == existing.id)).first() is None:
                seed_home(s, existing.id)   # additive: older databases get the sample routine, nothing is removed
            if s.exec(select(RouteDoc).where(RouteDoc.profile_id == existing.id)).first() is None:
                seed_routes(s, existing.id)
            return existing.id
        if existing:
            # Keep the profile row (the demo account points at it); replace everything under it.
            clear_profile(s, existing.id)
            p = existing
        else:
            p = Profile(name=name, is_sample=True)
            s.add(p)
            s.commit()
            s.refresh(p)
        for rec in records:
            s.add(MonthlyRecord(profile_id=p.id, period=rec.period, inputs_json=rec.model_dump_json(), is_sample=True))
        for m in json.loads(SAMPLE_PERSONAL.read_text(encoding="utf-8")).get("markers", []):
            s.add(ActionMarker(profile_id=p.id, action_id=m["action_id"], period=m["period"], is_sample=True))
        s.commit()
        seed_routes(s, p.id)
        return p.id


def clear_profile(s, profile_id: int) -> None:
    for model in (MonthlyRecord, ActionMarker, RouteDoc, JourneyLog, DailyTarget, PngReading, ImportedBill, HomeProfile, CheckIn, PointAdjustment):
        for r in s.exec(select(model).where(model.profile_id == profile_id)):
            s.delete(r)
    s.commit()


SAMPLE_ROUTES = Path(__file__).with_name("sample_routes.json")
SAMPLE_TRANSPORT = Path(__file__).with_name("sample_transport.json")
HABITS = Path(__file__).with_name("habits.json")


def seed_home(s, profile_id: int, commit: bool = True) -> None:
    """SAMPLE home routine and twelve days of check-ins for the demo student."""
    raw = json.loads(SAMPLE_ROUTES.read_text(encoding="utf-8"))
    if raw.get("home"):
        from datetime import date as _d, timedelta as _td
        s.add(HomeProfile(profile_id=profile_id, home_json=json.dumps(raw["home"])))
        c = raw["checkins"]
        day, i = _d.fromisoformat(c["from"]), 0
        while day <= _d.fromisoformat(c["to"]):
            for a in raw["home"]["appliances"]:
                v = c["ac_hours"][i] if a["id"] == "ac" else a["usual_hours"]
                s.add(CheckIn(profile_id=profile_id, day=day.isoformat(), kind="appliance", item_id=a["id"], value=v, is_sample=True))
            s.add(CheckIn(profile_id=profile_id, day=day.isoformat(), kind="cooking", item_id="breakfast", value=10, is_sample=True))
            s.add(CheckIn(profile_id=profile_id, day=day.isoformat(), kind="cooking", item_id="dinner", value=c["dinner_min"][i], is_sample=True))
            s.add(CheckIn(profile_id=profile_id, day=day.isoformat(), kind="waste", item_id="level", value=1.0, is_sample=True))
            day, i = day + _td(days=1), i + 1
    if commit:
        s.commit()


def seed_routes(s, profile_id: int) -> None:
    """SAMPLE routes, journey log and a few days of daily targets for the demo student."""
    raw = json.loads(SAMPLE_ROUTES.read_text(encoding="utf-8"))
    s.add(RouteDoc(profile_id=profile_id, is_sample=True,
                   routes_json=json.dumps({"routes": raw["routes"], "holidays": raw["holidays"]})))
    for j in raw["journeys"]:
        s.add(JourneyLog(profile_id=profile_id, day=j["day"], route_id=j["route_id"], status=j["status"],
                         legs_json=json.dumps(j.get("legs") or []), is_sample=True))
    seed_home(s, profile_id, commit=False)
    habits = [h for h in json.loads(HABITS.read_text(encoding="utf-8"))["habits"] if h["kind"] == "action"]
    for d in raw["targets"]:
        for i in range(d["of"]):
            h = habits[i % len(habits)]
            s.add(DailyTarget(profile_id=profile_id, day=d["day"], target_key=h["id"], habit_id=h["id"], label=h["label"],
                              category=h["category"], completed=i < d["done"], is_sample=True))
    s.commit()


def seed_transport(kind: str, doc_id: int, reset: bool = False) -> None:
    with session() as s:
        existing = s.exec(select(TransportDoc).where(TransportDoc.owner_kind == kind, TransportDoc.doc_id == doc_id)).first()
        if existing and not reset:
            return
        doc = existing or TransportDoc(owner_kind=kind, doc_id=doc_id, transport_json="", is_sample=True)
        doc.transport_json = json.dumps(json.loads(SAMPLE_TRANSPORT.read_text(encoding="utf-8"))[kind])
        s.add(doc)
        s.commit()


def seed_campus(reset: bool = False) -> int:
    with session() as s:
        existing = s.exec(select(CampusDoc).where(CampusDoc.is_sample == True)).first()  # noqa: E712
        if existing and not reset:
            return existing.id
        c = sample_campus()
        doc = existing or CampusDoc(name=c.name, campus_json="", is_sample=True)
        doc.campus_json = c.model_dump_json()
        s.add(doc)
        s.commit()
        s.refresh(doc)
        return doc.id


def seed_org(reset: bool = False) -> int:
    with session() as s:
        existing = s.exec(select(OrgDoc).where(OrgDoc.is_sample == True)).first()  # noqa: E712
        if existing and not reset:
            return existing.id
        o = sample_org()
        doc = existing or OrgDoc(name=o.name, org_json="", is_sample=True)
        doc.org_json = o.model_dump_json()
        s.add(doc)
        s.commit()
        s.refresh(doc)
        return doc.id


# Demo access for the SAMPLE institutions. Demo values only (fictional institutions, .test domains); override with
# environment variables, or set SEED_DEMO_USERS=0 on a real deployment. See docs/DEMO_ACCOUNTS.md.
DEMO = {
    "password": (os.environ.get("DEMO_PASSWORD") or "demo-pass-2026"),
    "campus": {"name": "Sample Engineering College (fictional)", "domain": "campus-demo.test",
               "member_code": (os.environ.get("DEMO_CAMPUS_CODE") or "CAMPUS-2026"),
               "admin_code": (os.environ.get("DEMO_CAMPUS_ADMIN_CODE") or "CAMPUS-ADMIN-2026")},
    "organization": {"name": "Sample Organisation (fictional)", "domain": "org-demo.test",
                     "member_code": (os.environ.get("DEMO_ORG_CODE") or "ORG-2026"),
                     "admin_code": (os.environ.get("DEMO_ORG_ADMIN_CODE") or "ORG-ADMIN-2026")},
    "users": [
        ("student@personal-demo.test", "Demo student", None, None, True),
        ("member@campus-demo.test", "Campus member", "campus", "member", False),
        ("admin@campus-demo.test", "Campus admin", "campus", "admin", False),
        ("staff@org-demo.test", "Organisation staff", "organization", "member", False),
        ("admin@org-demo.test", "Organisation admin", "organization", "admin", False),
    ],
}


def seed_accounts(campus_doc: int, org_doc: int, personal_profile: int) -> None:
    """Sample institutions (idempotent) and, unless SEED_DEMO_USERS=0, the demo accounts."""
    with session() as s:
        insts = {}
        for kind, doc in (("campus", campus_doc), ("organization", org_doc)):
            cfg = DEMO[kind]
            inst = s.exec(select(Institution).where(Institution.kind == kind, Institution.is_sample == True)).first()  # noqa: E712
            if inst is None:
                inst = Institution(kind=kind, name=cfg["name"], email_domains=cfg["domain"], doc_id=doc, is_sample=True,
                                   member_code_hash=hash_secret(cfg["member_code"]), admin_code_hash=hash_secret(cfg["admin_code"]))
                s.add(inst)
                s.commit()
                s.refresh(inst)
            insts[kind] = inst
        if os.environ.get("SEED_DEMO_USERS", "1") == "0":
            return
        for email, name, kind, role, is_student in DEMO["users"]:
            if s.exec(select(User).where(User.email == email)).first():
                continue
            if is_student:
                pid = personal_profile
            else:
                prof = Profile(name=name, is_sample=False)
                s.add(prof)
                s.commit()
                s.refresh(prof)
                pid = prof.id
            u = User(email=email, name=name, password_hash=hash_secret(DEMO["password"]), profile_id=pid, is_sample=True)
            s.add(u)
            s.commit()
            s.refresh(u)
            if kind:
                s.add(Membership(user_id=u.id, institution_id=insts[kind].id, role=role))
                s.commit()


def seed_all() -> None:
    pid = seed_personal()
    cid = seed_campus()
    oid = seed_org()
    seed_transport("campus", cid)
    seed_transport("organization", oid)
    seed_accounts(cid, oid, pid)
