import math

import pytest

from app.data.loader import load_factors
from app.engine.personal import PersonalInputs, personal_footprint

F = load_factors()


def inputs(**kw):
    base = {
        "period": "2026-10",
        "electricity": {"kwh": 100, "provenance": "measured"},
        "trips": [{"id": "bus", "mode": "bus", "factor_id": "bus_intracity",
                   "one_way_km": 12, "days_per_week": 5}],
        "fuels": [{"id": "lpg", "factor_id": "fuel_lpg", "quantity": 4}],
        "waste": {"kg": 10},
    }
    base.update(kw)
    return PersonalInputs.model_validate(base)


def test_lines_and_total():
    fp = personal_footprint(inputs(), F)
    kinds = {l.activity_id: l for l in fp.lines}
    assert kinds["electricity"].kg == pytest.approx(67.5)
    assert kinds["electricity"].factor.period_note == "latest published (FY 2025-26)"
    bus_km = 12 * 2 * 5 * 52 / 12
    assert kinds["bus"].kg == pytest.approx(round(bus_km, 3) * 0.015161)
    assert fp.all.total_kg == pytest.approx(sum(l.kg for l in fp.lines))


def test_uncertainty_rule_larger_band_and_rss():
    fp = personal_footprint(inputs(), F)
    by = {l.activity_id: l for l in fp.lines}
    assert by["electricity"].band == 0.05            # measured 5%, official 5%
    assert by["bus"].band == 0.10                    # entered 10% > official 5%
    assert by["lpg"].band == 0.15                    # derived factor 15% > entered 10%
    assert by["waste"].band == 0.40                  # assumed 30% < unverified 40%
    spread = math.sqrt(sum((l.kg * l.band) ** 2 for l in fp.lines))
    assert fp.all.high - fp.all.total_kg == pytest.approx(spread)


def test_unverified_toggle_changes_total():
    fp = personal_footprint(inputs(), F)
    assert fp.unverified_kg > 0
    assert fp.verified_only.total_kg == pytest.approx(fp.all.total_kg - fp.unverified_kg)
    assert "waste" not in fp.verified_only.line_ids
    assert "lpg" in fp.verified_only.line_ids        # derived counts as verified


def test_biggest_source_and_shares():
    fp = personal_footprint(inputs(), F)
    assert fp.all.biggest_source.category == "electricity"
    assert sum(c.share for c in fp.all.by_category) == pytest.approx(1)
    assert sum(fp.all.provenance_share.values()) == pytest.approx(1)
    assert fp.all.provenance_share["measured"] == pytest.approx(67.5 / fp.all.total_kg)


def test_green_tariff_counts_zero():
    fp = personal_footprint(inputs(electricity={"kwh": 100, "green_tariff": True}), F)
    assert next(l for l in fp.lines if l.activity_id == "electricity").kg == 0


def test_empty_inputs():
    fp = personal_footprint(PersonalInputs(period="2026-10"), F)
    assert fp.all.total_kg == 0 and fp.all.biggest_source is None
