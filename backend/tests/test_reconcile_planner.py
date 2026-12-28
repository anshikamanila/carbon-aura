import pytest

from app.data.loader import load_campus_actions, load_catalog, load_factors, sample_campus
from app.engine.campus import campus_predict
from app.engine.planner import plan_target
from app.engine.reconcile import DEFAULT_THRESHOLD, reconcile, reconcile_months

F, CAT = load_factors(), load_catalog()
LIB, TARIFF = load_campus_actions()


def test_gap_above_threshold_is_flagged_with_questions():
    r = reconcile(1000, 1200)
    assert r.gap_pct == pytest.approx(0.20) and r.flagged
    assert r.questions and all(q.endswith("?") for q in r.questions)


def test_gap_below_threshold_is_not_flagged():
    r = reconcile(1000, 1100)
    assert r.gap_pct == pytest.approx(0.10) and not r.flagged and r.questions == []


def test_actual_lower_than_predicted_asks_different_questions():
    r = reconcile(1000, 700)
    assert r.flagged and "vacation" in r.questions[0]


def test_threshold_is_configurable_and_default_is_15pct():
    assert DEFAULT_THRESHOLD == 0.15
    assert reconcile(1000, 1100, threshold=0.05).flagged


def test_monthly_reconciliation_on_sample():
    c = sample_campus()
    pred = campus_predict(c, CAT, F).kwh
    m = reconcile_months(pred, [(b.period, b.quantity) for b in c.electricity_bills])
    assert len(m.months) == 12
    assert any(x.flagged for x in m.months) and any(not x.flagged for x in m.months)
    assert m.annual.predicted_kwh == pytest.approx(pred)


def test_reachable_target():
    p = plan_target(sample_campus(), 0.10, list(LIB), TARIFF, CAT, F)
    assert p.reachable and p.achieved_pct >= 0.10
    costs = [s.inr_per_tonne for s in p.steps]
    assert costs == sorted(costs)                      # greedy, cheapest per tonne first
    pcts = [s.combined_pct for s in p.steps]
    assert pcts == sorted(pcts)


def test_unreachable_target_says_so():
    p = plan_target(sample_campus(), 0.90, list(LIB), TARIFF, CAT, F)
    assert not p.reachable and "NOT reachable" in p.message
    assert 0 < p.achieved_pct < 0.90


def test_plan_recomputes_combined_not_summed():
    p = plan_target(sample_campus(), 0.90, list(LIB), TARIFF, CAT, F)
    naive = sum(a.co2_saved_kg_year for a in p.actions if a.id in {s.action_id for s in p.steps})
    assert p.achieved_kg < naive   # fan discipline and hostel fan timers overlap


def test_measured_wattage_override_flips_label_and_narrows_range():
    c = sample_campus()
    before = next(r for r in campus_predict(c, CAT, F).rooms if r.id == "seminar")
    fans = next(l for l in before.loads if l.load_id == "fans")
    assert fans.line.provenance == "assumed" and fans.line.band == 0.30 and "unverified_wattage" in fans.line.flags

    load = next(l for l in next(r for r in c.rooms if r.id == "seminar").loads if l.id == "fans")
    load.watts, load.watts_provenance = 68, "measured"
    after = next(r for r in campus_predict(c, CAT, F).rooms if r.id == "seminar")
    fans2 = next(l for l in after.loads if l.load_id == "fans")
    assert fans2.line.provenance == "measured" and fans2.line.band == 0.05
    assert "unverified_wattage" not in fans2.line.flags
    assert fans2.kwh == pytest.approx(60 * 68 * 8 * 220 / 1000)
    assert (after.high - after.low) < (before.high - before.low)


def test_reconcile_and_planner_api():
    from fastapi.testclient import TestClient
    from app.main import app
    with TestClient(app) as c:
        r = c.post("/api/campus/reconcile", json={}).json()
        assert r["threshold_is_default"] and len(r["months"]) == 12
        p = c.post("/api/campus/plan-target", json={"target_pct": 0.1}).json()
        assert p["reachable"] and p["steps"]
        assert c.post("/api/campus/plan-target", json={"target_pct": 0.9}).json()["reachable"] is False
        m = c.post("/api/campus/rooms/seminar/loads/fans/measure", json={"watts": 68}).json()
        assert m["watts_provenance"] == "measured"
        pred = c.post("/api/campus/predict", json={}).json()
        fans = next(l for l in next(r for r in pred["rooms"] if r["id"] == "seminar")["loads"] if l["load_id"] == "fans")
        assert fans["line"]["provenance"] == "measured" and fans["line"]["band"] == 0.05
        assert c.post("/api/campus/rooms/nope/loads/fans/measure", json={"watts": 68}).status_code == 404
