"""Predicted vs actual electricity. Possible causes are offered as QUESTIONS, never as findings."""
from pydantic import BaseModel

DEFAULT_THRESHOLD = 0.15   # a default, not a standard; the UI labels it so and lets the team change it

QUESTIONS_OVER = [
    "Are there loads missing from the room list (pumps, lifts, street lights, hostel geysers)?",
    "Do ACs, labs or the server room run longer than the schedule says?",
    "Was this bill an estimated reading, or does it include arrears from an earlier month?",
    "Does this meter also supply another building?",
]
QUESTIONS_UNDER = [
    "Were rooms closed this month (vacation, exams, holidays)?",
    "Are the catalog wattages higher than the real appliances? Measuring a few would tell.",
    "Did the diesel generator cover power cuts (that energy is not on the bill)?",
    "Is part of the campus on a separate meter or rooftop solar?",
]


class Reconciliation(BaseModel):
    label: str
    predicted_kwh: float
    actual_kwh: float
    gap_kwh: float          # actual − predicted
    gap_pct: float          # gap ÷ predicted
    threshold: float
    flagged: bool
    questions: list[str]


def reconcile(predicted_kwh: float, actual_kwh: float, threshold: float = DEFAULT_THRESHOLD, label: str = "") -> Reconciliation:
    gap = actual_kwh - predicted_kwh
    pct = gap / predicted_kwh if predicted_kwh else 0.0
    flagged = abs(pct) > threshold
    qs = (QUESTIONS_OVER if gap > 0 else QUESTIONS_UNDER) if flagged else []
    return Reconciliation(label=label, predicted_kwh=predicted_kwh, actual_kwh=actual_kwh, gap_kwh=gap,
                          gap_pct=pct, threshold=threshold, flagged=flagged, questions=qs)


class MonthlyReconciliation(BaseModel):
    note: str
    annual: Reconciliation
    months: list[Reconciliation]


def reconcile_months(predicted_annual_kwh: float, bills: list[tuple[str, float]], threshold: float = DEFAULT_THRESHOLD) -> MonthlyReconciliation:
    """Monthly check against the annual prediction spread evenly over 12 months (a simplification, stated in `note`)."""
    per_month = predicted_annual_kwh / 12
    months = [reconcile(per_month, kwh, threshold, period) for period, kwh in bills]
    total_actual = sum(k for _, k in bills)
    annual_pred = per_month * len(bills)
    return MonthlyReconciliation(
        note="Predicted month = predicted year ÷ 12. Real use follows the term calendar and season, so single months can differ even when the year matches.",
        annual=reconcile(annual_pred, total_actual, threshold, f"{len(bills)} months"),
        months=months,
    )
