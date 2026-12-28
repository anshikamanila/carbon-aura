"""Personal dashboard windows: a day, a week (Mon–Sun) or a calendar month, split into four categories.

Monthly records are the source for electricity, cooking gas and waste. A window shorter than a month gets
the month's figure × (days in window ÷ days in month): labelled 'pro-rated'. A month with no record uses the
latest earlier record and is labelled 'predicted'. Travel comes from the user's common routes when they have
any (expected / confirmed / corrected journeys), otherwise from the monthly record's trips, pro-rated.
Every line still goes through emission(), so formulas, factors and ranges are the usual ones.
"""
import calendar
from datetime import date, timedelta
from typing import Callable, Iterable, Literal, Optional

from pydantic import BaseModel

from app.engine.emission import Activity, EmissionLine, emission, fmt
from app.engine.factors import Factor
from app.engine.personal import PersonalInputs, to_activities
from app.engine.routes import Journey, LogEntry, RouteBook, journeys_between
from app.engine.uncertainty import combined_abs

View = Literal["daily", "weekly", "monthly"]
CATEGORIES = [("travel", "Travel"), ("electricity", "Electricity"), ("cooking_gas", "Cooking gas"), ("waste", "Waste")]
Status = Literal["measured", "entered", "estimated", "pro_rated", "predicted", "from_routes", "from_checkins", "no_data"]


class Window(BaseModel):
    view: View
    start: date
    end: date
    label: str

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1


def window(view: View, day: date) -> Window:
    if view == "daily":
        return Window(view=view, start=day, end=day, label=day.strftime("%a %d %b %Y"))
    if view == "weekly":
        s = day - timedelta(days=day.weekday())
        e = s + timedelta(days=6)
        return Window(view=view, start=s, end=e, label=f"{s.strftime('%d %b')} – {e.strftime('%d %b %Y')}")
    s = day.replace(day=1)
    e = day.replace(day=calendar.monthrange(day.year, day.month)[1])
    return Window(view=view, start=s, end=e, label=day.strftime("%B %Y"))


def previous(w: Window) -> Window:
    return window(w.view, w.start - timedelta(days=1))


class CategoryResult(BaseModel):
    key: str
    label: str
    kg: float
    low: float
    high: float
    status: Status
    basis: str
    lines: list[EmissionLine]
    notes: list[str] = []


class DashboardWindow(BaseModel):
    window: Window
    total_kg: float
    low: float
    high: float
    categories: list[CategoryResult]
    provenance_share: dict[str, float]
    predicted_share: float               # share of kg that comes from predicted (no-record) months
    journeys: list[Journey] = []


def _months(w: Window) -> list[tuple[str, int, int]]:
    """(YYYY-MM, days of the window inside that month, days in that month)."""
    out, d = [], w.start
    while d <= w.end:
        dim = calendar.monthrange(d.year, d.month)[1]
        last = min(w.end, d.replace(day=dim))
        out.append((d.strftime("%Y-%m"), (last - d).days + 1, dim))
        d = last + timedelta(days=1)
    return out


def _record_for(period: str, records: dict[str, PersonalInputs]) -> tuple[Optional[PersonalInputs], bool]:
    """The month's record, or (latest earlier record, predicted=True), or the earliest one if none is earlier."""
    if period in records:
        return records[period], False
    earlier = sorted(p for p in records if p < period)
    if earlier:
        return records[earlier[-1]], True
    later = sorted(records)
    return (records[later[0]], True) if later else (None, True)


def _category(a: Activity) -> str:
    if a.kind == "trip":
        return "travel"
    if a.kind == "fuel":
        return "cooking_gas" if a.factor_id in ("fuel_lpg", "fuel_png") else "travel"
    return a.kind   # electricity / waste


CHECKIN_CATS = ("electricity", "cooking_gas", "waste")


def personal_window(w: Window, records: dict[str, PersonalInputs], book: RouteBook, log: Iterable[LogEntry],
                    factors: Iterable[Factor], png_scm: Optional[dict[str, float]] = None,
                    checkins: Optional[Callable[[date], dict[str, list[EmissionLine]]]] = None) -> DashboardWindow:
    """`checkins(day)` (optional) returns that day's check-in lines per category. They replace the pro-rated monthly
    figure, like routes replace monthly trips, except in the monthly view of a month that has its own record, where
    the bill wins (and the cross-check compares the two)."""
    factors = list(factors)
    use_routes = bool(book.routes)
    lines: dict[str, list[EmissionLine]] = {k: [] for k, _ in CATEGORIES}
    status_flags: dict[str, set[str]] = {k: set() for k, _ in CATEGORIES}
    predicted_kg = 0.0
    notes: dict[str, list[str]] = {k: [] for k, _ in CATEGORIES}

    for period, n, dim in _months(w):
        rec, predicted = _record_for(period, records)
        use_checks = checkins is not None and not (w.view == "monthly" and period in records)
        if use_checks:
            d = max(w.start, date(int(period[:4]), int(period[5:]), 1))
            last = min(w.end, date(int(period[:4]), int(period[5:]), dim))
            while d <= last:
                for cat, ls in checkins(d).items():
                    lines[cat].extend(ls)
                    status_flags[cat].add("from_checkins")
                d += timedelta(days=1)
        if rec is None:
            continue
        mid = date(int(period[:4]), int(period[5:]), 15)
        for a in to_activities(rec.model_copy(update={"period": period}), factors):
            cat = _category(a)
            if cat == "travel" and use_routes and a.kind == "trip":
                continue
            if use_checks and cat in CHECKIN_CATS:
                continue
            frac = n / dim
            base = a.quantity_formula or f"{fmt(a.quantity)} {a.unit}"
            src = f"latest record ({rec.period})" if predicted else period
            qf = base if frac == 1 and not predicted else f"({base}) in {src} × {n}/{dim} days"
            act = a.model_copy(update={
                "id": f"{a.id}:{period}", "quantity": round(a.quantity * frac, 6), "on_date": mid, "quantity_formula": qf,
                "provenance": "assumed" if predicted else a.provenance})
            line = emission(act, factors)
            lines[cat].append(line)
            if predicted:
                predicted_kg += line.kg
                status_flags[cat].add("predicted")
            elif frac < 1:
                status_flags[cat].add("pro_rated")
            else:
                status_flags[cat].add(a.provenance)
        if png_scm and period in png_scm:
            notes["cooking_gas"].append(f"PNG {fmt(png_scm[period])} SCM recorded for {period}; CO2 not calculated "
                                        f"(no sourced per-SCM factor yet, see docs/UNVERIFIED.md).")

    journeys: list[Journey] = []
    if use_routes:
        journeys = journeys_between(book, w.start, w.end, log, factors)
        for j in journeys:
            for lr in j.legs:
                if lr.line:
                    lines["travel"].append(lr.line)
        status_flags["travel"].add("from_routes")
        counts = {s: sum(1 for j in journeys if j.status == s) for s in ("expected", "confirmed", "corrected", "not_taken", "exception")}
        notes["travel"].append(", ".join(f"{v} {k.replace('_', ' ')}" for k, v in counts.items() if v) or "no journeys scheduled")

    cats: list[CategoryResult] = []
    for key, label in CATEGORIES:
        ls = lines[key]
        kg = sum(l.kg for l in ls)
        spread = combined_abs(l.abs_uncertainty for l in ls)
        fl = status_flags[key]
        status: Status = ("no_data" if not ls and not fl else "from_checkins" if "from_checkins" in fl else
                          "predicted" if "predicted" in fl else "from_routes" if "from_routes" in fl else "pro_rated" if "pro_rated" in fl else
                          "estimated" if fl == {"assumed"} else "measured" if fl == {"measured"} else "entered")
        basis = {"predicted": "no record for this period: predicted from your latest month",
                 "pro_rated": "your monthly figure, spread evenly over the days",
                 "from_routes": "your common routes, day by day",
                 "from_checkins": "your daily check-ins, calibrated to your bills",
                 "measured": "your bills / readings", "entered": "your entries", "estimated": "your estimates",
                 "no_data": "nothing recorded yet"}[status]
        cats.append(CategoryResult(key=key, label=label, kg=kg, low=max(kg - spread, 0), high=kg + spread, status=status,
                                   basis=basis, lines=ls, notes=notes[key]))

    all_lines = [l for c in cats for l in c.lines]
    total = sum(l.kg for l in all_lines)
    spread = combined_abs(l.abs_uncertainty for l in all_lines)
    prov = {p: 0.0 for p in ("measured", "entered", "assumed")}
    for l in all_lines:
        prov[l.provenance] += l.kg
    return DashboardWindow(window=w, total_kg=total, low=max(total - spread, 0), high=total + spread, categories=cats,
                           provenance_share={p: (v / total if total else 0.0) for p, v in prov.items()},
                           predicted_share=predicted_kg / total if total else 0.0, journeys=journeys)
