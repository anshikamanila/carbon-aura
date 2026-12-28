"""Campus and organisation bills: PDF upload, Gmail (n8n) with scope, manual entry; admins confirm, members can't."""
import io

import pytest
from fastapi.testclient import TestClient

from app.main import app

PW = "demo-pass-2026"


def _pdf(lines):
    from reportlab.pdfgen import canvas
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for i, line in enumerate(lines):
        c.drawString(60, 780 - 18 * i, line)
    c.save()
    return buf.getvalue()


BILL = ["BESCOM HT bill", "Billing Period: 01/11/2026 - 30/11/2026", "Pres. Rdg: 98000", "Prev. Rdg: 83000", "Constant: 1",
        "Units Consumed: 15000", "Current Bill Amt: 135000.00"]


def _login(c, mode, email, inst):
    assert c.post("/api/auth/login", json={"mode": mode, "email": email, "password": PW, "institution_id": inst}).status_code == 200


@pytest.mark.real_auth
def test_campus_pdf_gmail_manual_and_roles():
    with TestClient(app) as c:
        cid = c.get("/api/institutions?kind=campus").json()[0]["id"]
        _login(c, "campus", "member@campus-demo.test", cid)
        assert c.get("/api/campus/bills").json()["can_edit"] is False
        assert c.post("/api/campus/bills/pdf", files={"file": ("b.pdf", _pdf(BILL), "application/pdf")}).status_code == 403
        _login(c, "campus", "admin@campus-demo.test", cid)
        r = c.post("/api/campus/bills/pdf", files={"file": ("b.pdf", _pdf(BILL), "application/pdf")}).json()
        assert r["status"] == "pending_review" and r["reading"]["status"] == "checked"
        assert c.post("/api/campus/bills/pdf", files={"file": ("b.pdf", _pdf(BILL), "application/pdf")}).json()["status"] == "duplicate"
        p = c.get("/api/campus/bills").json()["pending"][0]
        assert p["kwh"] == 15000
        ok = c.post(f"/api/campus/bills/imports/{p['id']}/confirm", json={"period_end": "2026-11-30", "kwh": 15000}).json()
        assert ok["saved_period"] == "2026-11"
        assert any(b["period"] == "2026-11" and b["kwh"] == 15000 for b in c.get("/api/campus/bills").json()["recorded"])
        assert c.post("/api/campus/bills/manual", json={"period": "2026-11", "kwh": 14000}).status_code == 409
        assert c.post("/api/campus/bills/manual", json={"period": "2026-11", "kwh": 14000, "replace": True}).status_code == 200
        # Gmail (n8n) with scope=campus, using the admin's token
        tok = c.post("/api/me/integrations/token").json()["token"]
        g = TestClient(app).post("/api/ingest/electricity-bill", headers={"Authorization": f"Bearer {tok}"},
                                 json={"billing_period_start": "2026-12-01", "billing_period_end": "2026-12-31", "consumption_kwh": 16000,
                                       "source_ref": "campus-msg-1", "scope": "campus"}).json()
        assert g["status"] == "pending_review"
        assert any(x["source_label"] == "email import (n8n)" for x in c.get("/api/campus/bills").json()["pending"])
        # a personal account's token cannot post campus bills
        c.post("/api/auth/register", json={"mode": "personal", "email": "someone@example.test", "password": PW})
        t2 = c.post("/api/me/integrations/token").json()["token"]
        assert TestClient(app).post("/api/ingest/electricity-bill", headers={"Authorization": f"Bearer {t2}"},
                                    json={"billing_period_end": "2026-12-31", "consumption_kwh": 1, "scope": "campus"}).status_code == 403
        _login(c, "campus", "admin@campus-demo.test", cid)
        c.post("/api/demo/reset")          # leave the shared sample campus as other tests expect it


@pytest.mark.real_auth
def test_org_facility_bills():
    with TestClient(app) as c:
        oid = c.get("/api/institutions?kind=organization").json()[0]["id"]
        _login(c, "organization", "admin@org-demo.test", oid)
        info = c.get("/api/org/bills").json()
        fac = next(f["id"] for f in info["facilities"] if not f["linked_campus"])
        assert c.post("/api/org/bills/pdf", files={"file": ("b.pdf", _pdf(BILL), "application/pdf")}, data={"facility_id": "nope"}).status_code == 422
        r = c.post("/api/org/bills/pdf", files={"file": ("b.pdf", _pdf(BILL), "application/pdf")}, data={"facility_id": fac}).json()
        assert r["status"] == "pending_review"
        pid = c.get("/api/org/bills").json()["pending"][0]["id"]
        c.post(f"/api/org/bills/imports/{pid}/confirm", json={"period_end": "2026-11-30", "kwh": 15000})
        assert any(b["period"] == "2026-11" and b["facility_id"] == fac for b in c.get("/api/org/bills").json()["recorded"])
        assert c.get("/api/org/footprint", params={"start": "2026-11", "end": "2026-11"}).status_code == 200
        c.post("/api/demo/reset")
