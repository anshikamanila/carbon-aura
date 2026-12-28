"""Accounts, institution access, routes, dashboard windows, daily targets, EcoPoints, what-if and transport."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.data.loader import load_factors
from app.engine.dashboard import personal_window, window
from app.engine.rewards import DayTargets, garden, points
from app.engine.routes import Leg, LogEntry, Route, RouteBook, journeys_on
from app.engine.transport import BusRoute, Transport, TransportChange, apply_transport, transport_month
from app.main import app

PW = "demo-pass-2026"
F = load_factors()


def login(c, mode, email, inst=None, code=""):
    return c.post("/api/auth/login", json={"mode": mode, "email": email, "password": PW, "institution_id": inst, "access_code": code})


def inst_id(c, kind):
    return c.get(f"/api/institutions?kind={kind}").json()[0]["id"]


# ---------- access control (real auth, no override) ----------

@pytest.mark.real_auth
def test_institution_data_needs_sign_in_and_membership():
    with TestClient(app) as c:
        assert c.get("/api/campus").status_code == 401
        assert c.get("/api/org").status_code == 401
        assert c.get("/api/me/dashboard").status_code == 401
        lst = c.get("/api/institutions?kind=campus").json()
        assert set(lst[0]) == {"id", "kind", "name", "email_domains", "is_sample"}   # names only, no data
        assert login(c, "personal", "student@personal-demo.test").status_code == 200
        assert c.get("/api/me/dashboard").status_code == 200
        assert c.get("/api/campus").status_code == 403          # signed in, but not a campus member
        assert c.get("/api/org/footprint").status_code == 403
        rep = c.get("/api/report").json()
        assert rep["campus"] is None and rep["organization"] is None and rep["personal"] is not None


@pytest.mark.real_auth
def test_domain_alone_is_not_enough_and_roles_are_enforced():
    with TestClient(app) as c:
        cid = inst_id(c, "campus")
        new = {"mode": "campus", "password": PW, "institution_id": cid, "name": "N"}
        # right domain, wrong code
        r = c.post("/api/auth/register", json=new | {"email": "new1@campus-demo.test", "access_code": "guess"})
        assert r.status_code == 403
        # right code, wrong domain
        r = c.post("/api/auth/register", json=new | {"email": "new1@gmail.test", "access_code": "CAMPUS-2026"})
        assert r.status_code == 403 and "campus-demo.test" in r.json()["detail"]
        # both right: member
        r = c.post("/api/auth/register", json=new | {"email": "new1@campus-demo.test", "access_code": "CAMPUS-2026"})
        assert r.status_code == 200 and r.json()["memberships"]["campus"]["role"] == "member"
        assert c.get("/api/campus").status_code == 200
        # members cannot change campus data; admins can
        assert c.post("/api/campus/rooms/cr101/loads/fans/measure", json={"watts": 60}).status_code == 403
        assert c.put("/api/campus/transport", json={"routes": []}).status_code == 403
        assert login(c, "campus", "admin@campus-demo.test", cid).status_code == 200
        loads = c.get("/api/campus/rooms").json()[0]["loads"]
        room = c.get("/api/campus/rooms").json()[0]["id"]
        assert c.post(f"/api/campus/rooms/{room}/loads/{loads[0]['id']}/measure", json={"watts": loads[0]["watts"]}).status_code == 200
        # unknown institution and wrong password
        assert c.post("/api/auth/login", json={"mode": "campus", "email": "admin@campus-demo.test", "password": PW,
                                               "institution_id": 999}).status_code == 404
        assert c.post("/api/auth/login", json={"mode": "personal", "email": "admin@campus-demo.test",
                                               "password": "wrong-password"}).status_code == 401
        c.post("/api/auth/logout")
        assert c.get("/api/auth/me").status_code == 401


@pytest.mark.real_auth
def test_personal_data_is_per_user_and_institution_request_is_stored():
    with TestClient(app) as c:
        r = c.post("/api/auth/register", json={"mode": "personal", "email": "fresh@example.test", "password": PW})
        assert r.status_code == 200
        d = c.get("/api/me/dashboard").json()
        assert d["has_data"] is False                      # a new account sees nothing of the demo student
        assert c.post("/api/me/load-sample").status_code == 200
        assert c.get("/api/me/dashboard").json()["has_data"] is True
        assert c.post("/api/me/load-sample").status_code == 409
        r = c.post("/api/institutions/requests", json={"kind": "campus", "institution_name": "Some University",
                                                      "contact_email": "head@uni.test"})
        assert r.status_code == 200 and r.json()["received"]


# ---------- routes and journeys ----------

BOOK = RouteBook(routes=[Route(id="r", name="Home → Uni", outbound=[Leg(mode="walk", km=1),
                                                                   Leg(mode="metro", factor_id="metro_india", km=10)],
                               weekdays=[0, 1, 2, 3, 4], exceptions=[date(2026, 10, 27)])], holidays=[date(2026, 10, 30)])


def test_route_statuses_and_multi_mode_legs():
    mon = date(2026, 10, 26)
    j = journeys_on(BOOK, mon, [], F)[0]
    assert j.status == "expected" and j.kg == pytest.approx(2 * 10 * 0.024)      # metro both ways, walking adds zero
    assert all(l.line.provenance == "assumed" for l in j.legs if l.line)
    assert journeys_on(BOOK, date(2026, 10, 27), [], F)[0].status == "exception"   # cancelled class
    assert journeys_on(BOOK, date(2026, 10, 30), [], F)[0].status == "exception"   # holiday
    assert journeys_on(BOOK, date(2026, 10, 31), [], F) == []                      # Saturday: not scheduled
    nt = journeys_on(BOOK, mon, [LogEntry(day=mon, route_id="r", status="not_taken")], F)[0]
    assert nt.status == "not_taken" and nt.kg == 0
    cab = [Leg(mode="cab", factor_id="car_petrol_hatchback_lt1400", km=11, occupancy=2)]
    cor = journeys_on(BOOK, mon, [LogEntry(day=mon, route_id="r", status="corrected", legs=cab)], F)[0]
    assert cor.status == "corrected" and cor.kg > j.kg and all(l.line.provenance == "entered" for l in cor.legs)


def test_dashboard_windows_and_labels():
    from app.engine.personal import PersonalInputs
    recs = {"2026-10": PersonalInputs.model_validate({"period": "2026-10", "electricity": {"kwh": 310, "provenance": "measured"},
                                                      "waste": {"kg": 31}})}
    day = personal_window(window("daily", date(2026, 10, 15)), recs, RouteBook(), [], F)
    cats = {c.key: c for c in day.categories}
    assert cats["electricity"].kg == pytest.approx(10 * 0.675) and cats["electricity"].status == "pro_rated"
    month = personal_window(window("monthly", date(2026, 10, 15)), recs, RouteBook(), [], F)
    assert {c.key: c for c in month.categories}["electricity"].status == "measured"
    nov = personal_window(window("monthly", date(2026, 11, 15)), recs, RouteBook(), [], F)
    assert {c.key: c for c in nov.categories}["electricity"].status == "predicted" and nov.predicted_share > 0.99
    assert sum(c.kg for c in month.categories) == pytest.approx(month.total_kg)


# ---------- points and garden ----------

def test_points_rules_are_gentle():
    rules = {"points_per_completed_target": 10, "all_targets_bonus": 5, "min_targets": 3, "streak_bonus_per_day": 2,
             "streak_bonus_max_days": 5}
    d = lambda x: date(2026, 10, x)
    p = points([DayTargets(day=d(1), total=3, completed=3), DayTargets(day=d(2), total=3, completed=1)], d(2), rules)
    assert p.total == (30 + 5) + (10 + 2)        # day 2: one target, 2-day streak bonus
    gap = points([DayTargets(day=d(1), total=3, completed=3), DayTargets(day=d(3), total=3, completed=3)], d(3), rules)
    assert gap.total == 35 + 35                    # a missed day only pauses the streak; nothing is taken away
    g = garden(120, [{"points": 0, "name": "Seed", "unlock": "a"}, {"points": 100, "name": "Sprout", "unlock": "b"},
                     {"points": 300, "name": "Tree", "unlock": "c"}])
    assert g.name == "Sprout" and g.progress == pytest.approx(0.1) and g.unlocked == ["a", "b"]


def test_targets_api_choose_and_complete():
    with TestClient(app) as c:
        day = date.today().isoformat()
        t = c.get(f"/api/me/targets?day={day}").json()
        keys = [s["target_key"] for s in t["suggestions"]]
        assert 3 <= len(keys) <= 5
        assert c.put("/api/me/targets", json={"day": day, "target_keys": keys[:2]}).status_code == 422   # at least 3
        t = c.put("/api/me/targets", json={"day": day, "target_keys": keys[:3]}).json()
        first = t["selected"][0]
        r = c.post(f"/api/me/targets/{first['id']}/complete", json={"completed": True}).json()
        assert r["points_delta"] >= 10


# ---------- what-if and transport ----------

def test_whatif_recomputes_each_month():
    with TestClient(app) as c:
        none = c.post("/api/me/whatif", json={"changes": []}).json()
        assert none["saved_kg"] == pytest.approx(0)
        cut = c.post("/api/me/whatif", json={"changes": [{"type": "scale_electricity", "params": {"fraction": 0.2}}]}).json()
        assert cut["saved_kg"] > 0 and len(cut["series"]) == 6
        assert all(s["proposed_kg"] < s["baseline_kg"] for s in cut["series"])


def test_transport_route_from_fuel_and_scenario():
    r = BusRoute(id="a", name="A", vehicle_type="diesel", buses=2, km_per_trip=10, trips_per_day=4, days_per_month=25,
                 riders_per_trip=40, seats=50, km_per_unit=4)
    res = transport_month(Transport(routes=[r]), date(2026, 10, 15), F)
    rr = res.routes[0]
    assert rr.vehicle_km == 2000 and rr.energy == 500 and rr.kg == pytest.approx(500 * 2.644)
    assert rr.per_bus_kg == pytest.approx(rr.kg / 2) and rr.per_passenger_trip_kg == pytest.approx(rr.kg / (40 * 4 * 25 * 2))
    assert rr.line.scope == 1
    logged = r.model_copy(update={"logged_fuel_per_month": 400, "km_per_unit": None})
    fewer = apply_transport(Transport(routes=[logged]), [TransportChange(route_id="a", trips_per_day=2)])
    assert transport_month(fewer, date(2026, 10, 15), F).routes[0].energy == pytest.approx(200)   # own economy kept
    none = transport_month(Transport(routes=[r.model_copy(update={"km_per_unit": None})]), date(2026, 10, 15), F)
    assert none.routes[0].kg == 0 and none.routes[0].notes
