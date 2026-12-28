import csv
import io

from fastapi.testclient import TestClient

from app.data.loader import load_factors
from app.main import app


def test_methodology_lists_every_factor_with_source():
    with TestClient(app) as c:
        m = c.get("/api/methodology").json()
    ids = {f["id"] for f in m["factors"]}
    assert ids == {f.id for f in load_factors()}
    assert all(f["source_url"].startswith("http") for f in m["factors"])   # every shipped factor has a link today
    assert any(f["quality"] == "unverified" for f in m["factors"])
    assert m["caveats"] and m["placeholders"] and set(m["scopes"]) == {"1", "2", "3"}


def test_report_bundle():
    with TestClient(app) as c:
        r = c.get("/api/report").json()
    assert r["is_sample"] and len(r["campus"]["rooms"]) >= 12
    assert r["plan"]["target_pct"] == 0.2 and r["personal"]["top_actions"]


def test_csv_has_campus_and_personal_rows():
    with TestClient(app) as c:
        resp = c.get("/api/report.csv")
    assert resp.headers["content-type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(resp.text)))
    modes = {r["mode"] for r in rows}
    assert modes == {"campus", "personal", "organization"}
    assert all(r["formula"] and r["factor_id"] for r in rows)
    fans = next(r for r in rows if r["group"] == "Seminar hall" and "fan" in r["item"].lower())
    assert float(fans["kg_co2e"]) > 0
