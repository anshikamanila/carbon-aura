"""Illustrative uncertainty bands.

These percentages are PLACEHOLDERS chosen by the team, not measured values. The UI labels the
resulting ranges "illustrative" and docs/UNVERIFIED.md lists them.
"""
import math
from typing import Iterable

INPUT_BAND = {"measured": 0.05, "entered": 0.10, "assumed": 0.30}
FACTOR_BAND = {"official": 0.05, "derived": 0.15, "unverified": 0.40}


def line_band(provenance: str, quality: str) -> float:
    """Per line, use the larger of the input band and the factor band."""
    return max(INPUT_BAND[provenance], FACTOR_BAND[quality])


def combined_abs(abs_uncertainties: Iterable[float]) -> float:
    """Root-sum-of-squares of per-line absolute uncertainties (assumes the lines are independent)."""
    return math.sqrt(sum(u * u for u in abs_uncertainties))
