import pytest
from fastapi.testclient import TestClient

from app.data.loader import load_catalog, load_factors, load_org_actions, sample_campus, sample_org
from app.engine.actions import Prices, rank_actions
from app.engine.campus import campus_predict
from app.engine.org import (BOUNDARY_CAVEAT, Period, compare_periods, facility_average_inputs, org_footprint,
                            track_target)
from app.main import app

F = load_factors()
CP = {"sample-campus": campus_predict(sample_campus(), load_catalog(), F)}
ORG = sample_org()
YEAR2 = ORG.target.current


def fp(period=YEAR2):
    return org_footprint(ORG, period, F, CP)


def test_org_total_equals_sum_of_facility_totals():
    f = fp()
    assert f.summary.total_kg == pytest.approx(sum(t.kg for t in f.by_facility))
    assert len(f.by_facility) == 3


def test_scope_subtotals_sum_to_total():
    f = fp()
    assert set(f.by_scope) == {1, 2, 3}
    assert sum(f.by_scope.values()) == pytest.approx(f.summary.total_kg)
    for t in f.by_facility:
        assert sum(t.by_scope.values()) == pytest.approx(t.kg)


def test_linked_campus_facility_matches_campus_mode():
    t = next(t for t in fp().by_facility if t.id == "training")
    camp = CP["sample-campus"].summary
    assert t.kg == pytest.approx(camp.total_kg)
    assert (t.low, t.high) == (pytest.approx(camp.low), pytest.approx(camp.high))


def test_linked_campus_is_pro_rated_for_shorter_periods():
    t = next(t for t in fp(Period(start="2026-05", end="2026-10")).by_facility if t.id == "training")
    assert t.kg == pytest.approx(CP["sample-campus"].summary.total_kg * 6 / 12)


@pytest.mark.parametrize("base,cur,status,progress", [
    (1000, 900, "reduction", 0.10 / 0.15),
    (1000, 1000, "no change", 0.0),
    (1000, 1100, "increase", -0.10 / 0.15),
])
def test_target_progress(base, cur, status, progress):
    t = track_target(base, cur, 0.15)
    assert t.status == status and t.progress_pct == pytest.approx(progress)
    assert t.target_kg == pytest.approx(850)
    assert t.on_track is False


def test_target_reached():
    assert track_target(1000, 800, 0.15).on_track


def test_scopes_assigned_by_boundary():
    lines = [l.line for l in fp().lines]
    cat_scope = {(l.category, l.scope) for l in lines}
    assert ("company_vehicles", 1) in cat_scope and ("commuting", 3) in cat_scope
    assert ("business_travel", 3) in cat_scope and ("waste", 3) in cat_scope and ("electricity", 2) in cat_scope
    owned = next(l for l in lines if "owned_vehicle_scope1" in l.flags)
    assert owned.scope == 1 and owned.factor.scope == 3      # factor table says 3; owned fleet is scope 1


def test_commute_formula_and_assumed_label():
    line = next(l.line for l in fp().lines if l.facility_id == "pune" and "commuting by city bus" in l.line.label)
    km = 120 * 0.25 * 11 * 2 * 22
    assert line.kg == pytest.approx(km * 0.015161)
    assert line.provenance == "assumed" and line.formula.startswith("120 staff × 0.25 share × 11 km")


def test_dated_grid_factor_per_month():
    lines = [l for l in org_footprint(ORG, ORG.target.baseline, F, CP).lines if l.facility_id == "pune" and l.line.kind == "electricity"]
    assert {l.line.factor.value for l in lines} == {0.710, 0.675}   # Nov 2024–Mar 2025 vs Apr–Oct 2025


def test_period_comparison():
    c = compare_periods(ORG, ORG.target.baseline, YEAR2, F, CP)
    assert c.change_kg == pytest.approx(c.b_kg - c.a_kg) and c.b_kg < c.a_kg
    assert next(r for r in c.by_facility if r["id"] == "training")["change_kg"] == pytest.approx(0)


def test_facility_actions_reuse_rank_actions():
    pune = next(f for f in ORG.facilities if f.id == "pune")
    ranked = rank_actions(facility_average_inputs(pune, YEAR2), list(load_org_actions()),
                          Prices(tariff_inr_per_kwh=9, lpg_inr_per_kg=60), F)
    assert {r.id for r in ranked} >= {"office_ac_hours", "office_led", "equipment_off_hours", "office_waste_segregation"}


def test_caveat_text():
    assert "not a complete GHG Protocol inventory" in BOUNDARY_CAVEAT and "not BRSR-ready" in BOUNDARY_CAVEAT


def test_org_api_and_report_extensions():
    import csv
    import io
    with TestClient(app) as c:
        o = c.get("/api/org").json()
        assert o["is_sample"] and len(o["facilities"]) == 3 and "not BRSR-ready" in o["caveat"]
        f = c.get("/api/org/footprint").json()
        assert "lines" not in f and f["summary"]["total_kg"] == pytest.approx(sum(t["kg"] for t in f["by_facility"]))
        t = c.get("/api/org/target").json()["progress"]
        assert t["status"] == "reduction" and 0 < t["progress_pct"] < 1
        pune = c.get("/api/org/facility/pune").json()
        assert pune["actions"]["ranked"] and len(pune["monthly"]) == 12
        tr = c.get("/api/org/facility/training").json()
        assert "campus" in tr and tr["campus"]["reconcile"]["months"]
        cmp = c.get("/api/org/compare-facilities?a=pune&b=blr").json()["facilities"]
        assert [x["id"] for x in cmp] == ["pune", "blr"] and cmp[0]["kg_per_head"] > 0
        m = c.get("/api/methodology").json()
        assert any("not a complete GHG Protocol inventory" in x for x in m["caveats"])
        r = c.get("/api/report").json()
        assert "not BRSR-ready" in r["organization"]["caveat"]
        rows = list(csv.DictReader(io.StringIO(c.get("/api/report.csv").text)))
        org_rows = [x for x in rows if x["mode"] == "organization"]
        assert org_rows and {x["facility"] for x in org_rows} == {"Pune office", "Bengaluru office", "Training campus"}
        assert {x["scope"] for x in org_rows} == {"1", "2", "3"}
