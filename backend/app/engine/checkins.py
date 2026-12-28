"""Daily check-ins: cooking, home electricity and waste predicted from a routine, confirmed with one tap,
then calibrated against the user's own bills (the feedback loop).

  cooking  kg (or SCM) = minutes ÷ 60 × burner rate          (rate: placeholder → the user's own rate from refills)
  power    kWh         = watts × duty × hours ÷ 1000, per appliance
  waste    kg          = household × kg per person per day × level (less 0.5 / usual 1 / more 1.5)
A day with no check-in uses the routine ("expected", provenance assumed); a confirmed value is "entered".
calibration = what the bill says ÷ what the check-ins predicted for the same month; later predictions are multiplied by
it and the formula says so. Every line still goes through emission().
"""
from datetime import date, timedelta
from typing import Iterable, Literal, Optional

from pydantic import BaseModel, Field

from app.engine.emission import Activity, EmissionLine, emission, fmt
from app.engine.factors import Factor


class Meal(BaseModel):
    id: str
    label: str
    usual_min: float = Field(ge=0, le=600)


class Cooking(BaseModel):
    fuel: Literal["lpg", "png"] = "lpg"
    meals: list[Meal] = []


class Appliance(BaseModel):
    id: str
    label: str
    watts: float = Field(ge=0, le=20000)
    duty: float = Field(default=1.0, ge=0, le=1)
    usual_hours: float = Field(ge=0, le=24)


class WasteSetup(BaseModel):
    composting: bool = False


class Home(BaseModel):
    household: int = Field(default=1, ge=1, le=30)
    goal_pct: float = Field(default=0.10, ge=0, le=0.8)          # monthly reduction goal
    cooking: Cooking = Cooking()
    appliances: list[Appliance] = []
    waste: WasteSetup = WasteSetup()


class Rates(BaseModel):
    lpg_kg_per_hour: float
    png_scm_per_hour: float
    waste_kg_per_person_day: float
    lpg_source: str = "placeholder"          # "placeholder" or "your refills (…)"
    calib: dict[str, float] = {}             # category → bill ÷ check-in prediction
    calib_note: dict[str, str] = {}


class DayItem(BaseModel):
    kind: str
    item_id: str
    label: str
    usual: float
    value: float
    confirmed: bool
    unit: str


class DayCategory(BaseModel):
    key: str
    lines: list[EmissionLine]
    items: list[DayItem]


def _calib(r: Rates, cat: str, qty: float, qf: str) -> tuple[float, str]:
    c = r.calib.get(cat)
    if not c or abs(c - 1) < 0.005:
        return qty, qf
    return qty * c, f"({qf}) × {fmt(round(c, 3))} calibration ({r.calib_note.get(cat, 'your bill')})"


def day_categories(home: Home, day: date, checks: dict[tuple[str, str], float], rates: Rates,
                   factors: Iterable[Factor]) -> dict[str, DayCategory]:
    """Lines and one-tap items for one day. `checks` maps (kind, item_id) → confirmed value for that day."""
    factors = list(factors)
    out: dict[str, DayCategory] = {}

    # cooking
    items, minutes, confirmed_all = [], 0.0, True
    for m in home.cooking.meals:
        v = checks.get(("cooking", m.id))
        items.append(DayItem(kind="cooking", item_id=m.id, label=m.label, usual=m.usual_min, value=m.usual_min if v is None else v,
                             confirmed=v is not None, unit="min"))
        minutes += m.usual_min if v is None else v
        confirmed_all &= v is not None
    lines = []
    if minutes > 0:
        png = home.cooking.fuel == "png"
        rate = rates.png_scm_per_hour if png else rates.lpg_kg_per_hour
        qty = minutes / 60 * rate
        qf = f"{fmt(minutes)} min of cooking ÷ 60 × {fmt(rate)} {'SCM' if png else 'kg'}/h ({'placeholder' if png else rates.lpg_source})"
        qty, qf = _calib(rates, "cooking_gas", qty, qf)
        lines.append(emission(Activity(id=f"cook:{day.isoformat()}", kind="fuel", label="Cooking (check-in)", quantity=round(qty, 6),
                                       unit="SCM" if png else "kg", provenance="entered" if confirmed_all else "assumed",
                                       factor_id="fuel_png" if png else "fuel_lpg", on_date=day, quantity_formula=qf), factors))
    out["cooking_gas"] = DayCategory(key="cooking_gas", lines=lines, items=items)

    # appliances
    items, kwh, confirmed_all, parts = [], 0.0, True, []
    for a in home.appliances:
        v = checks.get(("appliance", a.id))
        h = a.usual_hours if v is None else v
        items.append(DayItem(kind="appliance", item_id=a.id, label=a.label, usual=a.usual_hours, value=h, confirmed=v is not None, unit="h"))
        k = a.watts * a.duty * h / 1000
        if k > 0:
            parts.append(f"{a.label} {fmt(a.watts)} W × {fmt(a.duty)} × {fmt(h)} h")
        kwh += k
        confirmed_all &= v is not None
    lines = []
    if kwh > 0:
        qty, qf = _calib(rates, "electricity", kwh, " + ".join(parts) + " ÷ 1000")
        lines.append(emission(Activity(id=f"power:{day.isoformat()}", kind="electricity", label="Home electricity (check-in)",
                                       quantity=round(qty, 6), unit="kWh", provenance="entered" if confirmed_all else "assumed",
                                       factor_id="grid_india", on_date=day, quantity_formula=qf), factors))
    out["electricity"] = DayCategory(key="electricity", lines=lines, items=items)

    # waste
    v = checks.get(("waste", "level"))
    level = 1.0 if v is None else v
    kgw = home.household * rates.waste_kg_per_person_day * level * (0.5 if home.waste.composting else 1.0)
    qf = (f"{home.household} people × {fmt(rates.waste_kg_per_person_day)} kg/person/day (placeholder) × {fmt(level)}"
          + (" × 0.5 composted (placeholder)" if home.waste.composting else ""))
    qty, qf = _calib(rates, "waste", kgw, qf)
    lines = [emission(Activity(id=f"waste:{day.isoformat()}", kind="waste", label="Household waste (check-in)", quantity=round(qty, 6),
                               unit="kg", provenance="entered" if v is not None else "assumed", factor_id="waste_household_landfill",
                               on_date=day, quantity_formula=qf), factors)] if qty > 0 else []
    out["waste"] = DayCategory(key="waste", lines=lines, items=[DayItem(kind="waste", item_id="level", label="Bin today", usual=1.0,
                                                                        value=level, confirmed=v is not None, unit="level")])
    return out


def month_prediction(home: Home, period: str, checks_by_day: dict[date, dict], rates: Rates,
                     factors: Iterable[Factor]) -> dict[str, float]:
    """Uncalibrated quantities the check-ins predict for a whole month (kWh, gas units, waste kg): used to calibrate."""
    factors = list(factors)
    y, m = (int(x) for x in period.split("-"))
    d = date(y, m, 1)
    raw = rates.model_copy(update={"calib": {}})
    tot = {"electricity": 0.0, "cooking_gas": 0.0, "waste": 0.0}
    while d.month == m:
        cats = day_categories(home, d, checks_by_day.get(d, {}), raw, factors)
        for k, c in cats.items():
            tot[k] += sum(_qty(l) for l in c.lines)
        d += timedelta(days=1)
    return tot


def _qty(l: EmissionLine) -> float:
    return l.kg / l.factor.value if l.factor.value else 0.0


def lpg_rate_from_refills(refills: list[tuple[date, float]], minutes_by_day: dict[date, float]) -> Optional[tuple[float, str]]:
    """Your own burner rate: kg of the latest refill ÷ hours cooked since the refill before it (needs 2 refills and logged minutes)."""
    r = sorted(refills)
    if len(r) < 2:
        return None
    (d0, kg0), (d1, _) = r[-2], r[-1]          # the cylinder bought on d0 lasted until the refill on d1
    mins = sum(v for d, v in minutes_by_day.items() if d0 <= d < d1)
    if mins < 600:            # fewer than 10 logged hours: not enough to trust
        return None
    return kg0 / (mins / 60), f"your refills ({d0.isoformat()} → {d1.isoformat()}: {fmt(kg0)} kg over {fmt(round(mins / 60, 1))} h)"
