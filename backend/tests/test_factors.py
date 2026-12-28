import copy
import json

import pytest
from pydantic import ValidationError

from app.data.loader import FACTORS_PATH
from app.engine.factors import parse_factors

REQUIRED = ["id", "label", "category", "scope", "value", "unit", "quality",
            "source_name", "source_url", "source_year", "notes"]


@pytest.fixture
def raw():
    with open(FACTORS_PATH, encoding="utf-8") as fh:
        return json.load(fh)


def test_shipped_factors_are_valid(raw):
    factors = parse_factors(raw)
    assert len(factors) > 0


def test_every_shipped_factor_has_every_required_field(raw):
    # Checks the file itself, so deleting a key (or blanking a source) in factors.json fails here.
    for item in raw["factors"]:
        for key in REQUIRED:
            assert key in item, f"{item.get('id')} lacks {key}"
        assert item["source_name"].strip(), f"{item['id']} has an empty source_name"
        if item["quality"] != "unverified":
            assert item["source_url"].startswith("http"), f"{item['id']} has no source_url"


@pytest.mark.parametrize("key", REQUIRED)
def test_missing_field_is_rejected(raw, key):
    broken = copy.deepcopy(raw)
    official = next(f for f in broken["factors"] if f["quality"] == "official")
    del official[key]
    with pytest.raises((ValidationError, ValueError)):
        parse_factors(broken)


def test_official_factor_without_url_is_rejected(raw):
    broken = copy.deepcopy(raw)
    official = next(f for f in broken["factors"] if f["quality"] == "official")
    official["source_url"] = ""
    with pytest.raises(ValidationError):
        parse_factors(broken)


def test_bad_quality_is_rejected(raw):
    broken = copy.deepcopy(raw)
    broken["factors"][0]["quality"] = "trust me"
    with pytest.raises(ValidationError):
        parse_factors(broken)


def test_duplicate_ids_are_rejected(raw):
    broken = copy.deepcopy(raw)
    broken["factors"].append(copy.deepcopy(broken["factors"][0]))
    with pytest.raises(ValueError):
        parse_factors(broken)
