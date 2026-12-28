from fastapi.testclient import TestClient

from app.main import app


def test_history_has_months_markers_and_before_after():
    with TestClient(app) as c:
        h = c.get("/api/history").json()
        assert len(h["months"]) == 6
        assert h["markers"][0]["period"] == "2026-08"
        ba = h["before_after"]
        assert ba["before"]["months"] == ["2026-05", "2026-06", "2026-07"]
        assert ba["after"]["avg_kg"] < ba["before"]["avg_kg"]


def test_save_month_then_history_reflects_it():
    with TestClient(app) as c:
        rec = c.get("/api/personal/sample").json()["records"][-1]["inputs"]
        rec["electricity"]["kwh"] = 500
        assert c.post("/api/history", json={"inputs": rec}).status_code == 200
        oct_ = [m for m in c.get("/api/history").json()["months"] if m["period"] == "2026-10"][0]
        assert oct_["by_category"]["electricity"] > 300


def test_trips_compare_endpoint():
    with TestClient(app) as c:
        r = c.post("/api/trips/compare", json={"distance_km": 12, "occupancy": 1, "days_per_week": 5}).json()
        assert len(r["results"]) == 5
        assert r["results"][0]["per_trip"] <= r["results"][-1]["per_trip"]


def test_rank_top3_and_combined():
    with TestClient(app) as c:
        rec = c.get("/api/personal/sample").json()["records"][0]["inputs"]
        r = c.post("/api/actions/rank", json={"inputs": rec, "combine": ["cab_to_metro", "share_cabs"]}).json()
        assert len(r["top3"]) == 3
        top = r["ranked"][0]
        assert top["co2_saved_kg_year"] > 0 and top["effort"] in ("Easy", "Medium", "Hard")
        comb = r["combined"]
        assert 0 < comb["co2_saved_kg_year"] < comb["naive_sum_kg_year"]
