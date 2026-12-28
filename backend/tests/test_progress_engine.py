from datetime import date

import pytest

from app.data.loader import load_actions, load_factors
from app.engine.actions import Prices, evaluate, rank_actions
from app.engine.personal import PersonalInputs
from app.engine.scenario import Change, apply_scenario, compare
from app.engine.trips import trip_compare

F = load_factors()
ACTIONS, PRICE_RAW = load_actions()
LIB = {a.id: a for a in ACTIONS}
PRICES = Prices(tariff_inr_per_kwh=PRICE_RAW["tariff_inr_per_kwh"]["value"], lpg_inr_per_kg=PRICE_RAW["lpg_inr_per_kg"]["value"])

BASE = PersonalInputs.model_validate({
    "period": "2026-10",
    "electricity": {"kwh": 150, "provenance": "measured"},
    "trips": [
        {"id": "cab", "mode": "cab", "factor_id": "car_petrol_hatchback_lt1400", "one_way_km": 14, "days_per_week": 2, "occupancy": 1},
        {"id": "bike", "mode": "two_wheeler", "factor_id": "twowheeler_motorcycle_lt125", "one_way_km": 7, "days_per_week": 5},
    ],
    "fuels": [{"id": "lpg", "factor_id": "fuel_lpg", "quantity": 5}],
    "waste": {"kg": 10},
})


def test_library_has_10_to_12_actions():
    assert 10 <= len(ACTIONS) <= 12


def test_trip_compare_vectors():
    res = {r.factor_id: r for r in trip_compare(12, ["car_petrol_sedan_lt1600", "bus_intracity"], 1, 5, F, date(2025, 10, 1))}
    assert res["car_petrol_sedan_lt1600"].per_trip == pytest.approx(1.836)
    assert res["bus_intracity"].per_trip == pytest.approx(0.181932)
    car = res["car_petrol_sedan_lt1600"]
    assert car.per_day == pytest.approx(1.836 * 2)
    assert car.per_year == pytest.approx(1.836 * 2 * 5 * 52)
    assert car.per_month == pytest.approx(car.per_year / 12)


def test_trip_compare_occupancy_only_for_vehicle_km():
    res = {r.factor_id: r for r in trip_compare(10, ["auto_cng", "bus_intracity"], 2, 5, F, date(2025, 10, 1))}
    assert res["auto_cng"].per_trip == pytest.approx(0.5384)
    assert res["bus_intracity"].per_trip == pytest.approx(10 * 0.015161)


def test_apply_scenario_does_not_mutate_baseline():
    apply_scenario(BASE, [Change(type="scale_electricity", params={"fraction": 0.5})])
    assert BASE.electricity.kwh == 150


def test_overlapping_actions_recomputed_together():
    """Combined saving < naive sum for overlapping actions."""
    for pair in [("cab_to_metro", "share_cabs"), ("ac_24", "led_lights"), ("bike_to_bus", "cycle_short_trips")]:
        a, b = (LIB[x] for x in pair)
        sa = evaluate(BASE, [a], PRICES, F)["co2_kg_year"]
        sb = evaluate(BASE, [b], PRICES, F)["co2_kg_year"]
        both = evaluate(BASE, [a, b], PRICES, F)["co2_kg_year"]
        assert 0 < both < sa + sb, pair


def test_independent_actions_add_up():
    a, b = LIB["ac_24"], LIB["pressure_cooker"]
    sa, sb = (evaluate(BASE, [x], PRICES, F)["co2_kg_year"] for x in (a, b))
    assert evaluate(BASE, [a, b], PRICES, F)["co2_kg_year"] == pytest.approx(sa + sb)


def test_rank_actions_fields_and_formula():
    ranked = {r.id: r for r in rank_actions(BASE, list(ACTIONS), PRICES, F)}
    ac = ranked["ac_24"]
    kwh = 150 * 0.10 * 12
    assert ac.co2_saved_kg_year == pytest.approx(kwh * 0.675)            # FY 2025-26 latest published
    assert ac.rupees_saved_year == pytest.approx(kwh * 8.0)
    assert ac.inr_per_tonne == pytest.approx(-(kwh * 8.0) / (kwh * 0.675 / 1000))   # negative: saves money
    assert ac.payback_years == 0
    led = ranked["led_lights"]
    assert led.annualised_cost_inr == pytest.approx(1500 / 5)
    assert led.payback_years == pytest.approx(1500 / led.rupees_saved_year)
    assert ranked["cab_to_metro"].rupees_saved_year is None              # fares are not sourced
    assert all(r.effort in ("Easy", "Medium", "Hard") for r in ranked.values())
    order = [r.co2_saved_kg_year for r in rank_actions(BASE, list(ACTIONS), PRICES, F)]
    assert order == sorted(order, reverse=True)


def test_non_applicable_actions_are_skipped():
    no_cab = BASE.model_copy(deep=True)
    no_cab.trips = [t for t in no_cab.trips if t.mode != "cab"]
    ids = {r.id for r in rank_actions(no_cab, list(ACTIONS), PRICES, F)}
    assert "cab_to_metro" not in ids and "share_cabs" not in ids


def test_compare_by_category():
    scen = apply_scenario(BASE, LIB["ac_24"].changes)
    c = compare(BASE, scen, F)
    assert c.by_category["electricity"] == pytest.approx(c.saved_kg)
