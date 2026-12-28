"""Unusual months in a monthly kWh series. Plain statistics, not machine learning.

Rule: if the same calendar month exists a year earlier, compare against it (seasonal check);
otherwise compare against the median of the other months using a robust z-score
(median absolute deviation). Both thresholds are defaults, not standards.
"""
import statistics

from pydantic import BaseModel

YOY_THRESHOLD = 0.25        # default: flag a ±25% change vs the same month last year (placeholder)
ROBUST_Z_THRESHOLD = 3.5    # default robust z cut-off (placeholder; a common rule of thumb)


class MonthCheck(BaseModel):
    period: str
    kwh: float
    method: str          # "same month last year" or "robust z vs other months"
    reference: float
    score: float         # % change, or robust z
    unusual: bool
    explanation: str


def check(series: list[tuple[str, float]]) -> list[MonthCheck]:
    by_period = dict(series)
    out = []
    for period, kwh in series:
        y, m = period.split("-")
        last_year = f"{int(y) - 1}-{m}"
        if last_year in by_period and by_period[last_year] > 0:
            ref = by_period[last_year]
            change = (kwh - ref) / ref
            out.append(MonthCheck(period=period, kwh=kwh, method="same month last year", reference=ref, score=change,
                                  unusual=abs(change) > YOY_THRESHOLD,
                                  explanation=f"{kwh:,.0f} kWh vs {ref:,.0f} kWh in {last_year} ({change:+.0%})."))
            continue
        others = [v for p, v in series if p != period]
        if len(others) < 3:
            continue
        med = statistics.median(others)
        mad = statistics.median(abs(v - med) for v in others) or 1e-9
        z = 0.6745 * (kwh - med) / mad
        out.append(MonthCheck(period=period, kwh=kwh, method="robust z vs other months", reference=med, score=z,
                              unusual=abs(z) > ROBUST_Z_THRESHOLD,
                              explanation=f"{kwh:,.0f} kWh vs a typical {med:,.0f} kWh (robust z {z:+.1f})."))
    return out
