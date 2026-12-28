"""Email bill import (n8n): token auth, review queue, duplicates, confirm writes a measured reading."""
import pytest
from fastapi.testclient import TestClient

from app.main import app

PW = "demo-pass-2026"
BILL = {"provider": "BESCOM", "billing_period_start": "2026-09-01", "billing_period_end": "2026-09-30",
        "consumption_kwh": "1,42", "bill_amount": "₹ 1,136.00", "source": "n8n-gmail", "source_ref": "msg-1"}


def _new_user(c, email):
    assert c.post("/api/auth/register", json={"mode": "personal", "email": email, "password": PW}).status_code == 200


@pytest.mark.real_auth
def test_token_review_confirm_and_duplicates():
    with TestClient(app) as c:
        _new_user(c, "ingest@example.test")
        assert c.post("/api/ingest/electricity-bill", json=BILL).status_code == 401                     # no token
        assert c.post("/api/ingest/electricity-bill", json=BILL, headers={"Authorization": "Bearer nope"}).status_code == 401
        tok = c.post("/api/me/integrations/token").json()["token"]
        h = {"Authorization": f"Bearer {tok}"}
        anon = TestClient(app)                     # n8n has no session cookie, only the token
        r = anon.post("/api/ingest/electricity-bill", json=BILL, headers=h).json()
        assert r["status"] == "pending_review"
        assert anon.post("/api/ingest/electricity-bill", json=BILL, headers=h).json()["status"] == "duplicate"
        # nothing reaches the footprint before review
        assert c.get("/api/me/inputs").json()["months"] == []
        q = c.get("/api/me/imports").json()["imports"]
        assert len(q) == 1 and q[0]["kwh"] == 142 and q[0]["amount_inr"] == 1136 and q[0]["source_label"] == "email import (n8n)"
        ok = c.post(f"/api/me/imports/{q[0]['id']}/confirm", json={"period_start": "2026-09-01", "period_end": "2026-09-30",
                                                                    "kwh": 142, "amount_inr": 1136}).json()
        assert ok["saved_period"] == "2026-09" and ok["provenance"] == "measured"
        e = c.get("/api/me/inputs").json()["months"][0]["inputs"]["electricity"]
        assert e["kwh"] == 142 and e["provenance"] == "measured" and e["source"] == "email import (n8n)"
        assert c.get("/api/me/imports").json()["imports"] == []
        # a second bill for the same month asks before replacing
        r2 = anon.post("/api/ingest/electricity-bill", json=BILL | {"source_ref": "msg-2", "consumption_kwh": 150}, headers=h).json()
        conflict = c.post(f"/api/me/imports/{r2['id']}/confirm", json={"period_start": "2026-09-01", "period_end": "2026-09-30", "kwh": 150})
        assert conflict.status_code == 409
        assert c.post(f"/api/me/imports/{r2['id']}/reject").status_code == 200
        # revoking the token stops the automation
        c.delete("/api/me/integrations/token")
        assert anon.post("/api/ingest/electricity-bill", json=BILL | {"source_ref": "msg-3"}, headers=h).status_code == 401


@pytest.mark.real_auth
def test_imports_are_per_user_and_empty_bills_refused():
    with TestClient(app) as a, TestClient(app) as b:
        _new_user(a, "a-ingest@example.test")
        _new_user(b, "b-ingest@example.test")
        h = {"Authorization": f"Bearer {a.post('/api/me/integrations/token').json()['token']}"}
        assert a.post("/api/ingest/electricity-bill", json={"provider": "X"}, headers=h).status_code == 422
        rid = a.post("/api/ingest/electricity-bill", json=BILL, headers=h).json()["id"]
        assert b.get("/api/me/imports").json()["imports"] == []
        assert b.post(f"/api/me/imports/{rid}/reject").status_code == 404
