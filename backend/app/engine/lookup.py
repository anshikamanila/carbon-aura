"""Date-aware factor lookup.

Some factors change every year (the CEA grid factor). Those share an id prefix and carry a
`valid_for` window, e.g. `grid_india_fy2023_24` and `grid_india_fy2025_26`. Asking for
`grid_india` on a date picks the right year. Plain factors (no `valid_for`) are looked up by exact id.
"""
from dataclasses import dataclass
from datetime import date
from typing import Iterable

from app.engine.factors import Factor


@dataclass(frozen=True)
class ResolvedFactor:
    factor: Factor
    note: str = ""          # shown next to the number, e.g. "latest published (FY 2025-26)"
    is_fallback: bool = False


def _fy_label(f: Factor) -> str:
    assert f.valid_for is not None
    return f"FY {f.valid_for.from_.year}-{str(f.valid_for.to.year)[-2:]}"


def factor_for(factors: Iterable[Factor], factor_id: str, on_date: date) -> ResolvedFactor:
    factors = list(factors)
    exact = next((f for f in factors if f.id == factor_id), None)
    if exact is not None and exact.valid_for is None:
        return ResolvedFactor(exact)

    # A dated series: either the family prefix ("grid_india") or one member's own id.
    family = factor_id if exact is None else factor_id.rsplit("_fy", 1)[0]
    series = sorted(
        (f for f in factors if f.valid_for is not None and f.id.startswith(family + "_")),
        key=lambda f: f.valid_for.from_,  # type: ignore[union-attr]
    )
    if not series:
        raise KeyError(f"unknown factor id: {factor_id}")

    for f in series:
        if f.valid_for.from_ <= on_date <= f.valid_for.to:  # type: ignore[union-attr]
            return ResolvedFactor(f, note=_fy_label(f))

    latest, earliest = series[-1], series[0]
    if on_date > latest.valid_for.to:  # type: ignore[union-attr]
        return ResolvedFactor(latest, note=f"latest published ({_fy_label(latest)})", is_fallback=True)
    if on_date < earliest.valid_for.from_:  # type: ignore[union-attr]
        return ResolvedFactor(earliest, note=f"earliest available ({_fy_label(earliest)})", is_fallback=True)

    # The date falls in a year we do not ship (e.g. FY 2024-25): use the most recent earlier year.
    earlier = [f for f in series if f.valid_for.to < on_date]  # type: ignore[union-attr]
    prev = earlier[-1]
    return ResolvedFactor(
        prev,
        note=f"no factor shipped for this year; using {_fy_label(prev)}",
        is_fallback=True,
    )
