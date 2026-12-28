"""AI opt-out, data export, account deletion, coarse saved places, and Gmail bills read by our own PDF reader."""
import base64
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


@pytest.mark.real_auth
def test_ai_switch_export_coarse_places_and_delete():
    with TestClient(app) as c:
        c.post("/api/auth/register", json={"mode": "personal", "email": "priv@example.test", "password": PW})
        assert c.get("/api/me/privacy").json()["ai_off"] is False
        assert c.put("/api/me/privacy", json={"ai_off": True}).json()["ai_off"] is True
        book = c.get("/api/me/routes").json()
        book["places"] = [{"label": "Home", "address": "Somewhere", "lat": 12.934567, "lon": 77.612345}]
        c.put("/api/me/routes", json=book)
        pl = c.get("/api/me/routes").json()["places"][0]
        assert (pl["lat"], pl["lon"]) == (12.93, 77.61)                    # stored to ~1 km only
        c.post("/api/me/inputs/electricity", json={"period": "2026-09", "kwh": 120, "provenance": "measured"})
        ex = c.get("/api/me/export").json()
        assert ex["account"]["email"] == "priv@example.test" and ex["account"]["ai_off"] and ex["monthly_records"]
        assert "password" not in str(ex["account"]).lower()
        assert c.post("/api/me/account/delete", json={"password": "wrong-password"}).status_code == 403
        assert c.post("/api/me/account/delete", json={"password": PW}).json()["deleted"]
        assert c.post("/api/auth/login", json={"mode": "personal", "email": "priv@example.test", "password": PW}).status_code == 401
        c.post("/api/auth/login", json={"mode": "personal", "email": "student@personal-demo.test", "password": PW})
        assert c.post("/api/me/account/delete", json={"password": PW}).status_code == 403       # demo accounts stay


@pytest.mark.real_auth
def test_gmail_pdf_read_locally_without_ai():
    with TestClient(app) as c:
        c.post("/api/auth/register", json={"mode": "personal", "email": "localpdf@example.test", "password": PW})
        h = {"Authorization": f"Bearer {c.post('/api/me/integrations/token').json()['token']}"}
        bill = _pdf(["BESCOM", "Billing Period: 01/09/2026 - 30/09/2026", "Pres. Rdg: 5230", "Prev. Rdg: 5088", "Constant: 1",
                     "Units Consumed: 142", "Current Bill Amt: 1136.00"])
        r = TestClient(app).post("/api/ingest/bill-pdf", headers=h, json={"pdf_base64": base64.b64encode(bill).decode(), "source_ref": "m-1"}).json()
        assert r["status"] == "pending_review"
        q = c.get("/api/me/imports").json()["imports"][0]
        assert q["kwh"] == 142 and q["source_label"] == "email import (n8n)"
        gas = _pdf(["Indane LPG Cash Memo", "Delivery Date: 06/10/2026", "Net Wt: 14.2 kg", "Net Amount: Rs. 905.00"])
        g = TestClient(app).post("/api/ingest/bill-pdf", headers=h, json={"pdf_base64": base64.b64encode(gas).decode(), "source_ref": "m-2"}).json()
        assert g["status"] == "pending_review"
        assert any(i["kind"] == "lpg" and i["quantity"] == 14.2 for i in c.get("/api/me/imports").json()["imports"])
        assert TestClient(app).post("/api/ingest/bill-pdf", json={"pdf_base64": "x" * 200}).status_code == 401
