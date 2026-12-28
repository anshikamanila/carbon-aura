"""Reference calculations. Every one must pass exactly."""
from datetime import date

import pytest

from app.data.loader import load_factors
from app.engine.emission import Activity, emission

FACTORS = load_factors()
FY26 = date(2025, 10, 15)   # inside FY 2025-26


def act(**kw):
    base = dict(id="x", kind="test", label="test", provenance="entered", on_date=FY26)
    base.update(kw)
    return Activity(**base)


def test_electricity_100_kwh():
    line = emission(act(quantity=100, unit="kWh", factor_id="grid_india"), FACTORS)
    assert line.kg == pytest.approx(67.5)
    assert line.formula == "100 kWh × 0.675 kg CO2/kWh = 67.5 kg CO2"
    assert line.scope == 2


def test_petrol_sedan_12_km():
    line = emission(act(quantity=12, unit="km", factor_id="car_petrol_sedan_lt1600", occupancy=1), FACTORS)
    assert line.kg == pytest.approx(1.836)


def test_city_bus_12_km():
    line = emission(act(quantity=12, unit="km", factor_id="bus_intracity"), FACTORS)
    assert line.kg == pytest.approx(0.181932)
    assert line.occupancy is None   # already per passenger-km; never divided


def test_diesel_10_litres():
    line = emission(act(quantity=10, unit="L", factor_id="fuel_diesel"), FACTORS)
    assert line.kg == pytest.approx(26.44)
    assert line.scope == 1


def test_cng_auto_two_passengers():
    line = emission(act(quantity=10, unit="km", factor_id="auto_cng", occupancy=2), FACTORS)
    assert line.kg == pytest.approx(0.5384)
    assert "÷ 2 occupants" in line.formula


def test_sixty_fans():
    # 60 fans × 75 W × 8 h × 220 days; 75 W is an assumed placeholder wattage.
    kwh = 60 * 75 * 8 * 220 / 1000
    assert kwh == pytest.approx(7920)
    line = emission(act(quantity=kwh, unit="kWh", factor_id="grid_india", provenance="assumed"), FACTORS)
    assert line.kg == pytest.approx(5346)


def test_unit_mismatch_is_rejected():
    with pytest.raises(ValueError):
        emission(act(quantity=10, unit="kg", factor_id="fuel_diesel"), FACTORS)
