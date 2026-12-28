import base64

import pytest
from fastapi.testclient import TestClient

from app.ai import anomaly, bill_scan, explain, providers
from app.ai.config import GEMINI, GROQ, OPENROUTER
from app.main import app

ACTION = {"id": "ac_24", "label": "Set the AC to 24 °C", "effort": "Easy", "co2_saved_kg_year": 98.0,
          "rupees_saved_year": 1162.0, "formula": "CO2 saved = (this month − this month with the action) × 12 = 98.0 kg/yr"}


@pytest.fixture
def keys(monkeypatch):
    for p in (GEMINI, GROQ, OPENROUTER):
        monkeypatch.setenv(p.key_env, "test-key")
    monkeypatch.setenv("AI_ENABLED", "1")


def fake_post(answers: dict):
    """answers maps a URL fragment to a callable or exception."""
    calls = []

    def _post(url, headers, body):
        calls.append(url)
        for frag, ans in answers.items():
            if frag in url:
                if isinstance(ans, Exception):
                    raise ans
                return ans
        raise RuntimeError("unexpected url")
    return _post, calls


def gemini_reply(text):
    return {"candidates": [{"content": {"parts": [{"text": text}]}}]}


def chat_reply(text):
    return {"choices": [{"message": {"content": text}}]}


def test_text_chain_order_gemini_then_groq_then_openrouter(keys, monkeypatch):
    post, calls = fake_post({"googleapis": RuntimeError("quota"), "groq.com": RuntimeError("down"), "openrouter": chat_reply("ok")})
    monkeypatch.setattr(providers, "_post", post)
    text, who = providers.generate("hi")
    assert (text, who) == ("ok", "openrouter")
    assert ["googleapis" in calls[0], "groq.com" in calls[1], "openrouter" in calls[2]] == [True, True, True]


def test_vision_chain_skips_groq(keys, monkeypatch):
    post, calls = fake_post({"googleapis": RuntimeError("x"), "openrouter": chat_reply("{}")})
    monkeypatch.setattr(providers, "_post", post)
    _, who = providers.generate("read", image=("aGk=", "image/png"))
    assert who == "openrouter" and not any("groq" in c for c in calls)


def test_unconfigured_providers_are_skipped(monkeypatch):
    for p in (GEMINI, GROQ, OPENROUTER):
        monkeypatch.delenv(p.key_env, raising=False)
    with pytest.raises(providers.AllProvidersFailed):
        providers.generate("hi")


def test_explain_disabled_uses_template_with_citations(monkeypatch):
    monkeypatch.delenv("AI_ENABLED", raising=False)
    e = explain.explain(ACTION)
    assert e.source in {"template", "cached"} and e.citations
    assert e.citations[0].id.startswith("cea")          # AC → grid factor passage
    assert all(c.url.startswith("http") for c in e.citations)


def test_explain_accepts_grounded_answer(keys, monkeypatch):
    ok = "Raising the set point cuts electricity, and each kWh on the Indian grid emits 0.675 kg CO2 [1]. The engine puts the saving at 98.0 kg a year."
    monkeypatch.setattr(providers, "_post", fake_post({"googleapis": gemini_reply(ok)})[0])
    monkeypatch.setattr(explain, "generate", providers.generate)
    e = explain.explain(ACTION)
    assert e.source == "gemini" and e.text == ok


def test_explain_rejects_invented_number(keys, monkeypatch):
    bad = "This saves 250 kg every year [1]."
    monkeypatch.setattr(providers, "_post", fake_post({"googleapis": gemini_reply(bad)})[0])
    monkeypatch.setattr(explain, "generate", providers.generate)
    e = explain.explain(ACTION)
    assert e.source == "template" and "250" in e.note


def test_explain_rejects_bad_citation():
    assert "cites a passage that was not provided" in explain.guard("See [7].", "context", 3)


IMG = base64.b64encode(b"\x89PNG fake image bytes").decode()


def test_bill_graph_ready_path_and_image_dropped():
    good = {"period_start": "2026-09-14", "period_end": "2026-10-13", "kwh": 128, "amount_inr": 940,
            "confidence": {"period_start": 0.9, "period_end": 0.9, "kwh": 0.95, "amount_inr": 0.9}, "_provider": "fake"}
    out = bill_scan.scan(IMG, "image/png", extractor=lambda img, mime: good)
    assert out["status"] == "ready" and out["questions"] == [] and out["fields"]["kwh"] == 128
    assert "image_b64" not in out


def test_bill_graph_low_confidence_asks_user():
    out = bill_scan.scan(None, demo=True)       # cached demo: amount confidence 0.62
    assert out["status"] == "needs_user" and any("amount inr" in q for q in out["questions"])


def test_bill_graph_flags_implausible_rate_and_bad_mime():
    weird = {"period_start": "2026-09-14", "period_end": "2026-10-13", "kwh": 100, "amount_inr": 9000,
             "confidence": dict.fromkeys(bill_scan.FIELDS, 0.99)}
    out = bill_scan.scan(IMG, "image/png", extractor=lambda i, m: weird)
    assert out["status"] == "needs_user" and any("₹90.00/kWh" in q for q in out["questions"])
    assert bill_scan.scan(IMG, "application/pdf")["status"] == "failed"


def test_bill_graph_extractor_failure_falls_back_to_manual():
    def boom(i, m):
        raise providers.AllProvidersFailed(["gemini: no key"])
    out = bill_scan.scan(IMG, "image/png", extractor=boom)
    assert out["status"] == "failed" and "by hand" in out["error"]


def test_confirm_writes_measured_record_and_anomaly_and_iot():
    with TestClient(app) as c:
        r = c.post("/api/ai/bill/confirm", json={"period_start": "2026-09-14", "period_end": "2026-10-13", "kwh": 128, "amount_inr": 940}).json()
        assert r["saved_period"] == "2026-10" and r["provenance"] == "measured"
        oct_ = c.get("/api/personal/sample").json()["records"][-1]["inputs"]["electricity"]
        assert oct_ == {"kwh": 128.0, "provenance": "measured", "bill_amount_inr": 940.0, "green_tariff": False, "source": "bill scan"}
        assert c.post("/api/ai/bill/scan", json={"demo": True}).json()["status"] == "needs_user"
        st = c.get("/api/ai/status").json()
        assert "test-key" not in str(st)
        an = c.get("/api/ai/anomaly?source=campus").json()["checks"]
        assert len(an) == 12 and all(x["method"] == "robust z vs other months" for x in an)
        plan = c.post("/api/ai/iot/plan", json={"hours": 3, "items": [{"part_id": "esp32", "count": 15, "on_pct": 100}]}).json()
        esp = next(x for x in plan["rows"] if x["group"] == "bench")
        assert esp["kwh"] == pytest.approx(15 * 0.5 * 3 / 1000)
        assert plan["room_kwh"] > plan["bench_kwh"] * 100
        c.post("/api/demo/reset")


def test_anomaly_seasonal_vs_last_year():
    series = [("2025-04", 100.0), ("2026-04", 140.0), ("2026-05", 100.0), ("2026-06", 101.0), ("2026-07", 99.0)]
    res = {x.period: x for x in anomaly.check(series)}
    assert res["2026-04"].method == "same month last year" and res["2026-04"].unusual
    assert res["2026-06"].unusual is False
