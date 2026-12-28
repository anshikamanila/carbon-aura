"""Reads factors.json from disk (the only I/O around the factor table)."""
import json
from functools import lru_cache
from pathlib import Path

from app.engine.actions import Action
from app.engine.campus import Appliance, Campus
from app.engine.factors import Factor, parse_factors

FACTORS_PATH = Path(__file__).with_name("factors.json")
ACTIONS_PATH = Path(__file__).with_name("actions.json")
APPLIANCES_PATH = Path(__file__).with_name("appliances.json")
SAMPLE_CAMPUS_PATH = Path(__file__).with_name("sample_campus.json")
CAMPUS_ACTIONS_PATH = Path(__file__).with_name("campus_actions.json")
SAMPLE_ORG_PATH = Path(__file__).with_name("sample_org.json")
ORG_ACTIONS_PATH = Path(__file__).with_name("org_actions.json")


@lru_cache(maxsize=1)
def load_factors(path: Path = FACTORS_PATH) -> tuple[Factor, ...]:
    with open(path, encoding="utf-8") as fh:
        return tuple(parse_factors(json.load(fh)))


@lru_cache(maxsize=1)
def load_actions() -> tuple[tuple[Action, ...], dict]:
    """Returns (action library, default prices). All numbers in actions.json are unverified placeholders."""
    with open(ACTIONS_PATH, encoding="utf-8") as fh:
        raw = json.load(fh)
    return tuple(Action.model_validate(a) for a in raw["actions"]), raw["prices"]


@lru_cache(maxsize=1)
def load_catalog() -> dict[str, Appliance]:
    """Appliance catalog. Every wattage is an unverified placeholder."""
    with open(APPLIANCES_PATH, encoding="utf-8") as fh:
        return {a["id"]: Appliance.model_validate(a) for a in json.load(fh)["appliances"]}


def sample_campus() -> Campus:
    """Builds the SAMPLE campus, filling each load's watts and duty cycle from the catalog."""
    with open(SAMPLE_CAMPUS_PATH, encoding="utf-8") as fh:
        raw = json.load(fh)
    cat = load_catalog()
    for room in raw["rooms"]:
        for ld in room["loads"]:
            app = cat[ld["appliance_id"]]
            ld.setdefault("watts", app.watts)
            ld.setdefault("duty_cycle", app.duty_cycle)
            ld.setdefault("watts_provenance", "assumed")
    return Campus.model_validate(raw)


@lru_cache(maxsize=1)
def load_campus_actions() -> tuple[tuple, float]:
    """Returns (campus action library, default tariff ₹/kWh). All numbers are unverified placeholders."""
    from app.engine.planner import CampusAction
    with open(CAMPUS_ACTIONS_PATH, encoding="utf-8") as fh:
        raw = json.load(fh)
    return tuple(CampusAction.model_validate(a) for a in raw["actions"]), raw["tariff_inr_per_kwh"]["value"]


@lru_cache(maxsize=1)
def load_org_actions() -> tuple[Action, ...]:
    """Office actions (placeholders), in the same Action shape the personal ranker uses."""
    with open(ORG_ACTIONS_PATH, encoding="utf-8") as fh:
        return tuple(Action.model_validate(a) for a in json.load(fh)["actions"])


def sample_org():
    """Builds the SAMPLE organisation's monthly records from the compact arrays in sample_org.json."""
    from app.engine.org import Organization
    raw = json.loads(SAMPLE_ORG_PATH.read_text(encoding="utf-8"))
    y, m = (int(x) for x in raw["months_from"].split("-"))
    periods = []
    for _ in range(24):
        periods.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    facilities = []
    for f in raw["facilities"]:
        months = []
        if "kwh" in f:
            for i, p in enumerate(periods):
                months.append({
                    "period": p, "electricity_kwh": f["kwh"][i], "waste_kg": f["waste_kg"][i],
                    "site_fuel": [{"factor_id": "fuel_diesel", "quantity": f["generator_diesel_l"][i], "label": "diesel generator"}]
                                 if "generator_diesel_l" in f else [],
                    "vehicle_fuel": [{"factor_id": "fuel_diesel", "quantity": f["fleet_diesel_l"][i], "label": "fleet diesel (fuel log)"}]
                                    if "fleet_diesel_l" in f else [],
                    "vehicle_km": [{"factor_id": "car_diesel_suv_lt2000", "quantity": f["fleet_km_suv_diesel"][i], "label": "fleet SUVs (km log)"}]
                                  if "fleet_km_suv_diesel" in f else [],
                    "business_travel": [{"factor_id": "car_petrol_hatchback_lt1400", "quantity": f["business_cab_km"][i], "label": "business cabs"}],
                })
        facilities.append({k: v for k, v in f.items() if k in {"id", "name", "city", "type", "campus_id", "commute"}} | {"months": months})
    return Organization.model_validate({"name": raw["name"], "target": raw["target"], "facilities": facilities})
