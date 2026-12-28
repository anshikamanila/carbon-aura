from datetime import date

import pytest

from app.data.loader import load_factors
from app.engine.lookup import factor_for

F = load_factors()


def test_inside_fy2023_24():
    r = factor_for(F, "grid_india", date(2023, 9, 1))
    assert r.factor.value == 0.727 and not r.is_fallback


def test_inside_fy2025_26():
    r = factor_for(F, "grid_india", date(2026, 3, 31))
    assert r.factor.value == 0.675 and not r.is_fallback


def test_after_latest_uses_latest_and_says_so():
    r = factor_for(F, "grid_india", date(2026, 10, 15))   # FY 2026-27
    assert r.factor.value == 0.675 and r.is_fallback
    assert r.note == "latest published (FY 2025-26)"


def test_inside_fy2024_25():
    r = factor_for(F, "grid_india", date(2024, 10, 15))
    assert r.factor.value == 0.710 and not r.is_fallback
    assert r.note == "FY 2024-25"


def test_gap_year_uses_previous():
    # Drop FY 2024-25 to simulate a year we do not ship.
    without = [f for f in F if f.id != "grid_india_fy2024_25"]
    r = factor_for(without, "grid_india", date(2024, 10, 15))
    assert r.factor.value == 0.727 and r.is_fallback
    assert "FY 2023-24" in r.note


def test_before_earliest():
    r = factor_for(F, "grid_india", date(2020, 1, 1))
    assert r.factor.id == "grid_india_fy2023_24" and r.is_fallback


def test_plain_factor_by_exact_id():
    assert factor_for(F, "fuel_diesel", date(2026, 1, 1)).factor.value == 2.644


def test_unknown_id():
    with pytest.raises(KeyError):
        factor_for(F, "nope", date(2026, 1, 1))
