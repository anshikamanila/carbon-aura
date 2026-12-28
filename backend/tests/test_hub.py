"""Gas imports, demo portal, targets from what-ifs, today's swaps, coach, labs and dashboard budgets."""
import datetime

import pytest
from fastapi.testclient import TestClient

from app.engine.labs import LabItem, LabSession, lab_result
from app.data.loader import load_factors
from app.integrations.gas_pdf import parse_gas_text
from app.main import app


def test_gas_text_parser_lpg_and_png():
    lpg = parse_gas_text("Indane LPG Cash Memo\nDelivery Date: 06/10/2026\nNet Wt: 14.2 kg\nNet Amount: Rs. 905.00")
    assert (lpg["kind"], lpg["quantity"], lpg["date"], lpg["amount_inr"], lpg["supplier"]) == ("lpg", 14.2, "2026-10-06", 905.0, "Indane")
    png = parse_gas_text("GAIL Gas PNG bill\nBilling Period: 01/09/2026 to 31/10/2026\nConsumption: 19.8 SCM\nAmount Payable: 1030.00")
    assert (png["kind"], png["quantity"], png["period_start"], png["period_end"]) == ("png", 19.8, "2026-09-01", "2026-10-31")


@pytest.mark.real_auth
def test_gas_import_confirm_lpg_and_png():
    with TestClient(app) as c:
        c.post("/api/auth/register", json={"mode": "personal", "email": "gas@example.test", "password": "demo-pass-2026"})
        h = {"Authorization": f"Bearer {c.post('/api/me/integrations/token').json()['token']}"}
        anon = TestClient(app)
        r = anon.post("/api/ingest/gas-bill", headers=h, json={"kind": "lpg", "date": "2026-10-06", "quantity": "14.2 kg", "bill_amount": "905", "source_ref": "g1"}).json()
        assert r["status"] == "pending_review"
        assert anon.post("/api/ingest/gas-bill", headers=h, json={"kind": "lpg", "date": "2026-10-06", "quantity": 14.2, "source_ref": "g1"}).json()["status"] == "duplicate"
        c.post("/api/me/portal/demo/import", json={"kind": "png", "index": 1})
        q = {i["kind"]: i for i in c.get("/api/me/imports").json()["imports"]}
        assert q["lpg"]["quantity"] == 14.2 and q["png"]["unit"] == "SCM" and q["png"]["source_label"] == "demo portal (simulated)"
        assert c.post(f"/api/me/imports/{q['lpg']['id']}/confirm", json={"period_end": "2026-10-06", "quantity": 14.2}).json()["kind"] == "lpg"
        assert c.post(f"/api/me/imports/{q['png']['id']}/confirm", json={"period_start": "2026-09-01", "period_end": "2026-10-31", "quantity": 19.8}).status_code == 200
        m = {x["period"]: x for x in c.get("/api/me/inputs").json()["months"]}
        ids = {l["id"]: l["kg"] for l in m["2026-10"]["lines"]}
        assert ids["lpg-refill-2026-10-06"] == pytest.approx(14.2 * 2.985) and ids["png"] == pytest.approx(19.8 * 1.9)


def test_whatif_today_target_and_coach():
    with TestClient(app) as c:
        w = c.get("/api/me/whatif/today?day=2026-10-26").json()["journeys"]       # a Monday: Home → College
        j = next(x for x in w if x["route_id"] == "home_college")
        bus = next(o for o in j["options"] if o["mode"] == "bus")
        assert bus["saved_kg"] > 0 and next(o for o in j["options"] if o["mode"] == "walk")["kg"] == 0
        today = datetime.date.today().isoformat()
        r = c.post("/api/me/targets/add", json={"day": today, "key": "whatif:test", "label": "Take the bus today", "category": "travel", "est_kg": bus["saved_kg"]})
        assert r.status_code == 200 and any(s["target_key"] == "whatif:test" for s in r.json()["selected"])
        assert c.post("/api/me/targets/add", json={"day": today, "key": "whatif:test", "label": "Take the bus today", "category": "travel", "est_kg": 0}).status_code == 409
        co = c.get("/api/me/coach").json()
        assert co["source"] == "template" and co["top_actions"] and co["projection_kg"] > 0


def test_lab_ac_heat_and_dashboards():
    s = LabSession(lab_type="mech", items=[LabItem(id="lathe", label="Lathe", watts=2000, count=1, duty=0.5)], hours_per_day=4, days=10, cop=4)
    r = lab_result(s, datetime.date(2026, 10, 15), load_factors())
    assert r.equipment_kwh == pytest.approx(40) and r.ac_kwh == pytest.approx(10) and r.kwh == pytest.approx(50)
    assert lab_result(s.model_copy(update={"ac_cooled": False}), datetime.date(2026, 10, 15), load_factors()).kwh == pytest.approx(40)
    with TestClient(app) as c:
        o = c.get("/api/campus/overview").json()
        assert o["budget"]["predicted_kg"] == pytest.approx(o["summary"]["total_kg"]) and len(o["heatmap"]["rows"][0]["kw"]) == 24
        assert set(o["scopes"]) == {"1", "2", "3"}
        assert c.put("/api/campus/goal", json={"goal_kg": 100000}).json()["goal_kg"] == 100000
        assert c.get("/api/campus/overview").json()["budget"]["goal_kg"] == 100000
        c.put("/api/campus/goal", json={})
        org = c.get("/api/org/overview").json()
        assert org["budget"]["goal_kg"] == pytest.approx(org["budget"]["goal_kg"]) and len(org["heatmap"]["months"]) == 12
        assert c.get("/api/campus/labs").json()["lab_types"][1]["equipment"][0]["watts"] > 0
