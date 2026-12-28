"""Daily check-ins, calibration against bills, monthly goal split and the bill cross-check on EcoPoints."""
import datetime as dt

import pytest
from fastapi.testclient import TestClient

from app.data.loader import load_factors
from app.engine.checkins import Appliance, Cooking, Home, Meal, Rates, day_categories, lpg_rate_from_refills
from app.main import app

F = load_factors()
R = Rates(lpg_kg_per_hour=0.16, png_scm_per_hour=0.21, waste_kg_per_person_day=0.4)
HOME = Home(household=3, cooking=Cooking(meals=[Meal(id="dinner", label="Dinner", usual_min=30)]),
            appliances=[Appliance(id="ac", label="AC", watts=1500, duty=0.7, usual_hours=4)])


def test_routine_then_one_tap_confirmations():
    d = dt.date(2026, 10, 15)
    cats = day_categories(HOME, d, {}, R, F)
    assert cats["cooking_gas"].lines[0].kg == pytest.approx(0.5 * 0.16 * 2.985)       # 30 min of LPG
    assert cats["electricity"].lines[0].kg == pytest.approx(4.2 * 0.675)
    assert cats["waste"].lines[0].kg == pytest.approx(3 * 0.4 * 0.497)
    assert all(l.provenance == "assumed" for c in cats.values() for l in c.lines)
    conf = day_categories(HOME, d, {("appliance", "ac"): 0, ("cooking", "dinner"): 60, ("waste", "level"): 0.5}, R, F)
    assert conf["electricity"].lines == [] and conf["cooking_gas"].lines[0].provenance == "entered"
    assert conf["waste"].lines[0].kg == pytest.approx(cats["waste"].lines[0].kg / 2)
    cal = day_categories(HOME, d, {}, R.model_copy(update={"calib": {"electricity": 0.5}, "calib_note": {"electricity": "Sep bill"}}), F)
    assert cal["electricity"].lines[0].kg == pytest.approx(4.2 * 0.675 * 0.5) and "calibration" in cal["electricity"].lines[0].formula


def test_own_burner_rate_from_two_refills():
    mins = {dt.date(2026, 9, 1) + dt.timedelta(days=i): 60 for i in range(40)}
    r = lpg_rate_from_refills([(dt.date(2026, 9, 1), 14.2), (dt.date(2026, 10, 11), 14.2)], mins)
    assert r[0] == pytest.approx(14.2 / 40)                # 40 hours cooked on one 14.2 kg cylinder
    assert lpg_rate_from_refills([(dt.date(2026, 9, 1), 14.2)], mins) is None


@pytest.mark.real_auth
def test_checkins_api_goal_and_cross_check():
    with TestClient(app) as c:
        c.post("/api/auth/register", json={"mode": "personal", "email": "check@example.test", "password": "demo-pass-2026"})
        c.put("/api/me/home", json=HOME.model_dump())
        today = dt.date.today()
        v = c.post("/api/me/checkins/confirm-all", params={"day": today.isoformat()}).json()
        assert all(i["confirmed"] for k in v["categories"].values() for i in k["items"])
        assert c.post("/api/me/checkins", json={"day": (today + dt.timedelta(days=1)).isoformat(), "kind": "waste", "item_id": "level", "value": 1}).status_code == 422
        d = c.get("/api/me/dashboard", params={"view": "daily", "day": today.isoformat()}).json()
        assert {x["key"]: x["status"] for x in d["current"]["categories"]}["electricity"] == "from_checkins"

        # Two billed months; the user ticked electricity targets claiming far more than the bill shows.
        c.post("/api/me/inputs/electricity", json={"period": "2026-08", "kwh": 200, "provenance": "measured"})
        c.post("/api/me/inputs/electricity", json={"period": "2026-09", "kwh": 198, "provenance": "measured"})
        from app.db import DailyTarget, User, session
        from sqlmodel import select
        with session() as s:
            pid = s.exec(select(User).where(User.email == "check@example.test")).first().profile_id
            for i in range(10):
                s.add(DailyTarget(profile_id=pid, day=f"2026-09-{i + 1:02d}", target_key="ac_24", habit_id="ac_24", label="AC 24",
                                  category="electricity", est_kg=2.0, completed=True))
            s.commit()
        a = c.get("/api/me/alerts").json()["alerts"]
        assert len(a) == 1 and a[0]["points"] < 0 and a[0]["detail"]["claimed_kwh"] > 20
        g = c.get("/api/me/goal", params={"day": "2026-10-15"}).json()
        assert g["has_goal"] and g["cut_day_kg"] == pytest.approx(g["cut_month_kg"] / 31)
        # the bill is corrected: the cut is refunded
        c.post("/api/me/inputs/electricity", json={"period": "2026-09", "kwh": 160, "provenance": "measured", "replace": True})
        a = c.get("/api/me/alerts").json()["alerts"]      # the cut is gone; the bill now confirms the ticks: a small bonus
        assert [x["category"] for x in a] == ["electricity_verified"] and a[0]["points"] == 10 * 2
        assert c.get("/api/me/targets/ai").json()["source"] == "engine"        # AI off in tests: engine order


def test_impact_uses_only_measured_bills_without_overlap():
    with TestClient(app) as c:
        r = c.get("/api/me/impact").json()
        assert r["has_data"] and r["months_compared"] * 2 <= r["measured_months"]
        assert r["first_period"].split(" to ")[1] < r["last_period"].split(" to ")[0]
        assert "not proof" in r["note"]


@pytest.mark.real_auth
def test_weather_sensitivity_and_adjusted_check(monkeypatch):
    from app.integrations import weather
    assert weather.sensitivity([(10, 100), (40, 130), (70, 160), (100, 190)]) == pytest.approx(1.0)   # 1 kWh per degree-day
    assert weather.sensitivity([(10, 100), (11, 120)]) is None                                          # too little data
    # A hotter month: the bill rises, but weather explains it, so the ticks are confirmed rather than cut.
    hot = {"2026-04": 40.0, "2026-05": 120.0}
    monkeypatch.setattr(weather, "monthly_cdd", lambda lat, lon, periods: {p: hot[p] for p in periods if p in hot})
    with TestClient(app) as c:
        c.post("/api/auth/register", json={"mode": "personal", "email": "weather@example.test", "password": "demo-pass-2026"})
        book = c.get("/api/me/routes").json()
        book["places"] = [{"label": "Home", "address": "Bengaluru", "lat": 12.97, "lon": 77.59}]
        c.put("/api/me/routes", json=book)
        c.put("/api/me/home", json=HOME.model_dump())                     # AC 1500 W × 0.7 × 4 h: the routine fallback sensitivity
        c.post("/api/me/inputs/electricity", json={"period": "2026-04", "kwh": 200, "provenance": "measured"})
        c.post("/api/me/inputs/electricity", json={"period": "2026-05", "kwh": 230, "provenance": "measured"})
        from app.db import DailyTarget, User, session
        from sqlmodel import select
        with session() as s:
            pid = s.exec(select(User).where(User.email == "weather@example.test")).first().profile_id
            for i in range(5):
                s.add(DailyTarget(profile_id=pid, day=f"2026-05-{i + 1:02d}", target_key="ac_24", habit_id="ac_24", label="AC 24",
                                  category="electricity", est_kg=2.0, completed=True))
            s.commit()
        a = c.get("/api/me/alerts").json()["alerts"]
        assert len(a) == 1 and a[0]["category"] == "electricity_verified"
        d = a[0]["detail"]
        assert d["weather_kwh"] > 30 and d["expected_kwh"] > 230 and "routine" in d["weather_source"]


@pytest.mark.real_auth
def test_gas_check_from_refill_intervals():
    with TestClient(app) as c:
        c.post("/api/auth/register", json={"mode": "personal", "email": "gascheck@example.test", "password": "demo-pass-2026"})
        for day in ("2026-07-01", "2026-08-10", "2026-09-19"):           # two cylinders, each 40 days: no longer than before
            c.post("/api/me/inputs/lpg-refill", json={"day": day, "kg": 14.2, "provenance": "measured"})
        from app.db import DailyTarget, User, session
        from sqlmodel import select
        with session() as s:
            pid = s.exec(select(User).where(User.email == "gascheck@example.test")).first().profile_id
            for i in range(10):
                s.add(DailyTarget(profile_id=pid, day=f"2026-08-{i + 11:02d}", target_key="pressure_cooker", habit_id="pressure_cooker",
                                  label="Pressure cooker", category="cooking_gas", est_kg=0.6, completed=True))
            s.commit()
        a = c.get("/api/me/alerts").json()["alerts"]
        gas = [x for x in a if x["category"] == "gas"]
        assert len(gas) == 1 and gas[0]["points"] < 0 and gas[0]["detail"]["claimed_kg"] > 1
        # the next cylinder lasts much longer: the check confirms instead
        c.post("/api/me/inputs/lpg-refill", json={"day": "2026-11-18", "kg": 14.2, "provenance": "measured"})
        with session() as s:
            for i in range(10):
                s.add(DailyTarget(profile_id=pid, day=f"2026-09-{i + 20:02d}", target_key="pressure_cooker", habit_id="pressure_cooker",
                                  label="Pressure cooker", category="cooking_gas", est_kg=0.6, completed=True))
            s.commit()
        cats = {x["category"] for x in c.get("/api/me/alerts").json()["alerts"]}
        assert "gas_verified" in cats
