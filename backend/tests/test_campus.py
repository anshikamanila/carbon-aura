import pytest
from fastapi.testclient import TestClient

from app.data.loader import load_catalog, load_factors, sample_campus
from app.engine.campus import Campus, CampusChange, apply_campus_changes, campus_predict, compare_campus
from app.main import app

F, CAT = load_factors(), load_catalog()


def test_sixty_fan_vector_inside_campus_predict():
    c = Campus.model_validate({
        "name": "t", "on_date": "2026-10-15", "calendars": {"academic": 220},
        "rooms": [{"id": "hall", "name": "Hall", "type": "hall", "loads": [
            {"id": "fans", "appliance_id": "ceiling_fan", "count": 60, "watts": 75, "hours_per_day": 8}]}],
    })
    p = campus_predict(c, CAT, F)
    load = p.rooms[0].loads[0]
    assert load.kwh == pytest.approx(7920)
    assert load.line.kg == pytest.approx(5346)
    assert load.line.formula.startswith("60 × 75 W × 8 h × 220 days ÷ 1000 = 7,920 kWh")
    assert "unverified_wattage" in load.line.flags and load.line.band == 0.30


def test_sample_seminar_hall_fans_match_vector():
    p = campus_predict(sample_campus(), CAT, F)
    hall = next(r for r in p.rooms if r.id == "seminar")
    assert next(l for l in hall.loads if l.load_id == "fans").line.kg == pytest.approx(5346)


def test_sample_has_twelve_rooms_and_scope1_lines():
    p = campus_predict(sample_campus(), CAT, F)
    assert len(p.rooms) == 12
    scopes = {l.label: l.scope for l in p.site_lines}
    assert scopes == {"Diesel generator": 1, "Canteen LPG": 1}
    assert p.by_scope[1] == pytest.approx(sum(l.kg for l in p.site_lines))
    assert p.summary.total_kg == pytest.approx(sum(r.kg for r in p.rooms) + p.by_scope[1])


def test_rooms_sorted_by_co2():
    p = campus_predict(sample_campus(), CAT, F)
    kgs = [r.kg for r in p.rooms]
    assert kgs == sorted(kgs, reverse=True)
    assert [r.rank for r in p.rooms] == list(range(1, 13))


def test_changing_ac_hours_changes_room_and_campus_totals():
    base = sample_campus()
    cmp = compare_campus(base, [CampusChange(op="set_hours", category="ac", value=4)], CAT, F)
    assert cmp.saved_kg > 0
    by_id = {r.id: r for r in cmp.rooms}
    assert by_id["server"].saved_kg > 0              # 24 h -> 4 h
    assert by_id["cr101"].saved_kg == 0              # no AC in that room
    ac = next(l for l in next(r for r in cmp.baseline.rooms if r.id == "cr201").loads if l.load_id == "ac")
    assert ac.kwh == pytest.approx(2 * 1500 * 7 * 220 * 0.7 / 1000)


def test_room_specific_change_only_touches_that_room():
    cmp = compare_campus(sample_campus(), [CampusChange(op="set_count", room_id="complab", load_id="pcs", value=20)], CAT, F)
    changed = [r.id for r in cmp.rooms if abs(r.saved_kg) > 1e-9]
    assert changed == ["complab"]


def test_led_swap_halves_lighting():
    base = sample_campus()
    scen = apply_campus_changes(base, [CampusChange(op="swap_appliance", category="lighting",
                                                    from_appliance="tube_fluorescent", to_appliance="led_tube")], CAT)
    lights = next(l for l in next(r for r in scen.rooms if r.id == "cr101").loads if l.id == "lights")
    assert lights.appliance_id == "led_tube" and lights.watts == 20
    assert base.rooms[0].loads[1].appliance_id == "tube_fluorescent"    # baseline untouched


def test_campus_api_roundtrip():
    with TestClient(app) as c:
        assert len(c.get("/api/campus/rooms").json()) == 12
        p = c.post("/api/campus/predict", json={}).json()
        assert p["rooms"][0]["kg"] >= p["rooms"][-1]["kg"]
        r = c.post("/api/scenarios/compare", json={"changes": [{"op": "set_hours", "category": "ac", "value": 4}]}).json()
        assert r["scenario_kg"] < r["baseline_kg"]
        room = {"id": "newlab", "name": "New lab", "type": "lab", "loads": [
            {"id": "f", "appliance_id": "ceiling_fan", "count": 4, "watts": 75, "hours_per_day": 6}]}
        assert c.post("/api/campus/rooms", json=room).status_code == 200
        assert len(c.get("/api/campus/rooms").json()) == 13
        room["loads"][0]["appliance_id"] = "warp_drive"
        assert c.post("/api/campus/rooms", json=room).status_code == 422
