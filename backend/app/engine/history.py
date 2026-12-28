"""Before/after comparison of monthly footprints around the month an action started."""
from pydantic import BaseModel

from app.engine.personal import Footprint


class PeriodStats(BaseModel):
    months: list[str]
    avg_kg: float
    avg_by_category: dict[str, float]


class BeforeAfter(BaseModel):
    split_period: str
    before: PeriodStats
    after: PeriodStats
    change_kg: float      # after − before (negative = lower)
    change_pct: float
    note: str


def _stats(fps: list[Footprint], verified_only: bool) -> PeriodStats:
    n = len(fps) or 1
    cats: dict[str, float] = {}
    for fp in fps:
        for c in (fp.verified_only if verified_only else fp.all).by_category:
            cats[c.category] = cats.get(c.category, 0.0) + c.kg / n
    total = sum((fp.verified_only if verified_only else fp.all).total_kg for fp in fps) / n
    return PeriodStats(months=[fp.period for fp in fps], avg_kg=total, avg_by_category=cats)


def before_after(footprints: list[Footprint], split_period: str, verified_only: bool = False) -> BeforeAfter:
    """Average monthly CO2e before the split month vs from the split month on."""
    before = _stats([f for f in footprints if f.period < split_period], verified_only)
    after = _stats([f for f in footprints if f.period >= split_period], verified_only)
    change = after.avg_kg - before.avg_kg
    return BeforeAfter(
        split_period=split_period, before=before, after=after, change_kg=change,
        change_pct=change / before.avg_kg if before.avg_kg else 0.0,
        note="Averages of the months on each side. A drop can also come from season or term changes, not only the action.",
    )
