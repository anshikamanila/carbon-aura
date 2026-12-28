from fastapi.testclient import TestClient

from app.data.seed import seed_personal
from app.main import app


def client():
    return TestClient(app)


def test_health():
    with client() as c:
        assert c.get("/api/health").json() == {"status": "ok"}


def test_factors_endpoint_returns_count():
    with client() as c:
        body = c.get("/api/factors").json()
        assert body["count"] == len(body["factors"]) > 0


def test_sample_profile_has_six_months():
    with client() as c:
        body = c.get("/api/personal/sample").json()
        assert body["profile"]["is_sample"] is True
        assert len(body["records"]) == 6


def test_seed_is_idempotent():
    with client():
        first = seed_personal()
        assert seed_personal() == first


def test_calculate_sample_month():
    with client() as c:
        rec = c.get("/api/personal/sample").json()["records"][-1]
        fp = c.post("/api/personal/calculate", json=rec["inputs"]).json()
        assert fp["all"]["total_kg"] > fp["verified_only"]["total_kg"] > 0
        assert all(line["formula"] and line["factor"]["source_name"] for line in fp["lines"])


def test_calculate_rejects_unknown_factor():
    with client() as c:
        r = c.post("/api/personal/calculate", json={"period": "2026-10", "fuels": [
            {"id": "x", "factor_id": "fuel_unobtainium", "quantity": 1}]})
        assert r.status_code == 422
