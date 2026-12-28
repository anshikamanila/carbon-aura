"""Daily check-ins (cooking, home electricity, waste), the monthly goal split into weeks and days, the bill
cross-check that keeps EcoPoints honest, and quiet AI personalisation of daily targets.

Cross-check (electricity): when a month's bill arrives, the kWh the user's ticked electricity targets claimed to save
are compared with what the bill shows against the month before. If less than half of the claimed saving is visible,
the points those targets earned are cut in proportion and the user is told why. Season and guests also move bills,
so the rule is lenient and the message says so. AI only phrases messages and orders suggestions; it never sets a number.
"""
import calendar
import hashlib
import json
import time
from datetime import date, timedelta
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import select

from app.auth import Principal, current_user
from app.data.loader import load_factors
from app.db import CheckIn, DailyTarget, HomeProfile, MonthlyRecord, PointAdjustment, session
from app.engine.checkins import Home, Rates, day_categories, lpg_rate_from_refills, month_prediction
from app.engine.lookup import factor_for
from app.engine.personal import PersonalInputs, personal_footprint

router = APIRouter(prefix="/api/me")
DEFAULTS = Path(__file__).resolve().parents[1] / "data" / "home_defaults.json"
CLAIM_VISIBLE = 0.5          # at least half the claimed kWh saving must show on the bill
MIN_CLAIM_SHARE = 0.03       # ignore claims under 3% of the baseline (noise)
MIN_CALIB_DAYS = 7           # a week of check-ins in a billed month before calibrating


def defaults() -> dict:
    return json.loads(DEFAULTS.read_text(encoding="utf-8"))


def load_home(s, pid: int) -> Optional[Home]:
    h = s.exec(select(HomeProfile).where(HomeProfile.profile_id == pid)).first()
    return Home.model_validate_json(h.home_json) if h else None


def _checks(s, pid: int) -> dict[date, dict[tuple[str, str], float]]:
    out: dict[date, dict] = {}
    for c in s.exec(select(CheckIn).where(CheckIn.profile_id == pid)).all():
        out.setdefault(date.fromisoformat(c.day), {})[(c.kind, c.item_id)] = c.value
    return out


def _records(s, pid: int) -> dict[str, PersonalInputs]:
    rows = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == pid)).all()
    return {r.period: PersonalInputs.model_validate_json(r.inputs_json) for r in rows}


def rates_for(s, pid: int, home: Home) -> Rates:
    d = defaults()
    r = Rates(lpg_kg_per_hour=d["burner"]["lpg_kg_per_hour"], png_scm_per_hour=d["burner"]["png_scm_per_hour"],
              waste_kg_per_person_day=d["waste_kg_per_person_day"]["value"])
    checks, recs = _checks(s, pid), _records(s, pid)
    refills = [(date.fromisoformat(f.id[11:]), f.quantity) for rec in recs.values() for f in rec.fuels if f.id.startswith("lpg-refill-")]
    minutes = {day: sum(v for (k, _), v in c.items() if k == "cooking") for day, c in checks.items()}
    own = lpg_rate_from_refills(refills, minutes)
    if own:
        r.lpg_kg_per_hour, r.lpg_source = round(own[0], 4), own[1]
    # Calibrate against the most recent billed month that has check-ins in it.
    for period in sorted(recs, reverse=True):
        y, m = (int(x) for x in period.split("-"))
        if sum(1 for day in checks if day.year == y and day.month == m) < MIN_CALIB_DAYS:
            continue
        pred = month_prediction(home, period, checks, r, load_factors())
        rec = recs[period]
        actual = {"electricity": rec.electricity.kwh if rec.electricity and rec.electricity.provenance == "measured" else None,
                  "waste": rec.waste.kg if rec.waste and rec.waste.provenance == "measured" else None}
        for cat, a in actual.items():
            if a and pred[cat] > 0:
                r.calib[cat] = max(0.3, min(3.0, a / pred[cat]))
                r.calib_note[cat] = f"{calendar.month_abbr[m]} {y} bill ÷ check-ins"
        break
    return r


def checkin_fn(s, pid: int):
    """For the dashboard: day → {category: lines}; None if the user has no routine yet."""
    home = load_home(s, pid)
    if home is None:
        return None
    rates, checks, f = rates_for(s, pid, home), _checks(s, pid), load_factors()
    return lambda day: {k: c.lines for k, c in day_categories(home, day, checks.get(day, {}), rates, f).items()}


# ---------- routine ----------

@router.get("/home")
def get_home(who: Principal = Depends(current_user)) -> dict:
    d = defaults()
    with session() as s:
        h = load_home(s, who.profile_id)
    return {"has_home": h is not None, "home": (h or Home.model_validate(d["default_home"])).model_dump(),
            "chips": {"meal_minutes": d["meal_minutes"], "appliance_hours": d["appliance_hours"], "waste_levels": d["waste_levels"]},
            "notes": {"burner": d["burner"]["note"], "waste": d["waste_kg_per_person_day"]["note"], "all": d["_note"]}}


@router.put("/home")
def put_home(h: Home, who: Principal = Depends(current_user)) -> dict:
    if len({a.id for a in h.appliances}) != len(h.appliances) or len({m.id for m in h.cooking.meals}) != len(h.cooking.meals):
        raise HTTPException(status_code=422, detail="Each meal and appliance needs a different name.")
    with session() as s:
        row = s.exec(select(HomeProfile).where(HomeProfile.profile_id == who.profile_id)).first() or HomeProfile(profile_id=who.profile_id, home_json="")
        row.home_json = h.model_dump_json()
        s.add(row)
        s.commit()
    return {"saved": True}


# ---------- one-tap daily check-ins ----------

def _day_view(s, who: Principal, day: date) -> dict:
    home = load_home(s, who.profile_id)
    if home is None:
        return {"has_home": False, "day": day}
    rates = rates_for(s, who.profile_id, home)
    cats = day_categories(home, day, _checks(s, who.profile_id).get(day, {}), rates, load_factors())
    return {"has_home": True, "day": day,
            "categories": {k: {"kg": sum(l.kg for l in c.lines), "items": [i.model_dump() for i in c.items],
                               "lines": [l.model_dump() for l in c.lines]} for k, c in cats.items()},
            "rates": {"lpg_kg_per_hour": rates.lpg_kg_per_hour, "lpg_source": rates.lpg_source, "calibration": rates.calib,
                      "calibration_note": rates.calib_note}}


@router.get("/checkins")
def get_checkins(day: Optional[date] = None, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        return _day_view(s, who, day or date.today())


class CheckInIn(BaseModel):
    day: date
    kind: str = Field(pattern="^(cooking|appliance|waste)$")
    item_id: str = Field(min_length=1, max_length=60)
    value: Optional[float] = Field(default=None, ge=0, le=1440)     # None = back to the routine


@router.post("/checkins")
def post_checkin(c: CheckInIn, who: Principal = Depends(current_user)) -> dict:
    if c.day > date.today():
        raise HTTPException(status_code=422, detail="Check-ins are for today or earlier.")
    with session() as s:
        for row in s.exec(select(CheckIn).where(CheckIn.profile_id == who.profile_id, CheckIn.day == c.day.isoformat(),
                                                CheckIn.kind == c.kind, CheckIn.item_id == c.item_id)):
            s.delete(row)
        if c.value is not None:
            s.add(CheckIn(profile_id=who.profile_id, day=c.day.isoformat(), kind=c.kind, item_id=c.item_id, value=c.value))
        s.commit()
        return _day_view(s, who, c.day)


@router.post("/checkins/confirm-all")
def confirm_all(day: date, who: Principal = Depends(current_user)) -> dict:
    """'As usual': confirm every routine value for the day in one tap."""
    if day > date.today():
        raise HTTPException(status_code=422, detail="Check-ins are for today or earlier.")
    with session() as s:
        home = load_home(s, who.profile_id)
        if home is None:
            raise HTTPException(status_code=404, detail="Set up your home routine first.")
        have = _checks(s, who.profile_id).get(day, {})
        for m in home.cooking.meals:
            if ("cooking", m.id) not in have:
                s.add(CheckIn(profile_id=who.profile_id, day=day.isoformat(), kind="cooking", item_id=m.id, value=m.usual_min))
        for a in home.appliances:
            if ("appliance", a.id) not in have:
                s.add(CheckIn(profile_id=who.profile_id, day=day.isoformat(), kind="appliance", item_id=a.id, value=a.usual_hours))
        if ("waste", "level") not in have:
            s.add(CheckIn(profile_id=who.profile_id, day=day.isoformat(), kind="waste", item_id="level", value=1.0))
        s.commit()
        return _day_view(s, who, day)


# ---------- monthly goal, split into weeks and days ----------

@router.get("/goal")
def goal(day: Optional[date] = None, who: Principal = Depends(current_user)) -> dict:
    day = day or date.today()
    f = load_factors()
    with session() as s:
        recs = _records(s, who.profile_id)
        home = load_home(s, who.profile_id)
        cur = date(day.year, day.month, 1).strftime("%Y-%m")
        done = [r for r in s.exec(select(DailyTarget).where(DailyTarget.profile_id == who.profile_id, DailyTarget.completed == True)).all()  # noqa: E712
                if r.day.startswith(cur)]
    base_period = max((p for p in recs if p < cur), default=None)
    if base_period is None:
        return {"has_goal": False, "note": "Add one month of bills to set a goal."}
    baseline = personal_footprint(recs[base_period], f).all.total_kg
    pct = home.goal_pct if home else 0.10
    dim = calendar.monthrange(day.year, day.month)[1]
    target_cut = baseline * pct
    claimed = sum(r.est_kg for r in done)
    return {"has_goal": True, "goal_pct": pct, "baseline_period": base_period, "baseline_kg": baseline,
            "month_target_kg": baseline - target_cut, "cut_month_kg": target_cut, "cut_week_kg": target_cut / dim * 7,
            "cut_day_kg": target_cut / dim, "claimed_month_kg": claimed, "days_in_month": dim, "day_of_month": day.day,
            "on_track": claimed >= target_cut * day.day / dim,
            "note": f"Goal: {round(pct * 100)}% below {base_period}. Ticked targets are estimates until the bill arrives; the bill check confirms them."}


# ---------- bill cross-check → point adjustments and alerts ----------

def _grid(day: date) -> float:
    return factor_for(load_factors(), "grid_india", day).factor.value


def _home_coords(s, pid: int) -> Optional[tuple[float, float]]:
    from app.db import RouteDoc
    d = s.exec(select(RouteDoc).where(RouteDoc.profile_id == pid)).first()
    if not d:
        return None
    for pl in json.loads(d.routes_json).get("places", []):
        if pl.get("label", "").strip().lower() == "home" and pl.get("lat") is not None and pl.get("lon") is not None:
            return float(pl["lat"]), float(pl["lon"])
    return None


def _ai_on(s, who: Principal) -> bool:
    from app.ai.config import ai_enabled
    from app.db import User
    u = s.get(User, who.user_id)
    return ai_enabled() and not (u and u.ai_off)


def _ai_reason(s, who: Principal, facts: str, fallback: str) -> str:
    """Two friendly sentences from the AI chain, using only the given facts; rejected (template kept) if it adds any number."""
    if not _ai_on(s, who):
        return fallback
    from app.ai.explain import _numbers
    from app.ai.providers import AllProvidersFailed, generate
    prompt = ("Explain this electricity or gas bill check to a student in at most three short, kind sentences. Mention the weather "
              "adjustment if there is one, say clearly what happened to their EcoPoints and why, and suggest one thing to check. "
              "Use ONLY numbers that appear in the facts; never add any. Facts: " + facts)
    try:
        text, _ = generate(prompt)
    except AllProvidersFailed:
        return fallback
    return fallback if (_numbers(text) - _numbers(facts)) or len(text) > 600 else text.strip()


def _upsert(s, who: Principal, period: str, category: str, points: int, reason: str, detail: dict, out: list, facts: str = "") -> None:
    row = s.exec(select(PointAdjustment).where(PointAdjustment.profile_id == who.profile_id, PointAdjustment.period == period,
                                               PointAdjustment.category == category)).first()
    if row and row.points == points:
        out.append(row)
        return
    reason = _ai_reason(s, who, facts or reason, reason)
    if row:
        row.points, row.reason, row.detail_json, row.seen = points, reason, json.dumps(detail), False
    else:
        row = PointAdjustment(profile_id=who.profile_id, period=period, category=category, points=points, reason=reason,
                              detail_json=json.dumps(detail), created_at=time.time())
    s.add(row)
    out.append(row)


def _drop(s, who: Principal, period: str, category: str) -> None:
    for row in s.exec(select(PointAdjustment).where(PointAdjustment.profile_id == who.profile_id, PointAdjustment.period == period,
                                                    PointAdjustment.category == category)):
        s.delete(row)


def _cooling_k_from_routine(home: Optional[Home], cdd_base: Optional[float]) -> Optional[float]:
    """Fallback weather sensitivity before there are enough bills: the routine's fans + AC kWh in a month ÷ that month's CDD."""
    if not home or not cdd_base:
        return None
    cool = sum(a.watts * a.duty * a.usual_hours / 1000 * 30.4 for a in home.appliances
               if any(w in (a.id + " " + a.label).lower() for w in ("ac", "air con", "fan", "cooler")))
    return cool / cdd_base if cool > 0 else None


def run_checks(s, who: Principal) -> list[PointAdjustment]:
    """Electricity: claimed kWh vs the drop the bill shows, against the same month last year when there is one
    (otherwise the previous bill), adjusted for weather at the home address. Gas: claimed kg vs how much longer the
    cylinder lasted than the one before. Lenient rules either way; points are cut in proportion, or a small bonus is
    added when the bill confirms the claim. All numbers are deterministic; AI only words the message."""
    from app.integrations.weather import BASE_C, monthly_cdd, sensitivity
    recs = _records(s, who.profile_id)
    rules = json.loads((Path(__file__).resolve().parents[1] / "data" / "habits.json").read_text(encoding="utf-8"))["rules"]
    ppt, bonus = rules["points_per_completed_target"], rules.get("verified_bonus_per_target", 2)
    out: list = []
    done = s.exec(select(DailyTarget).where(DailyTarget.profile_id == who.profile_id, DailyTarget.completed == True)).all()  # noqa: E712

    # ---- electricity ----
    kwh = {p: r.electricity.kwh for p, r in recs.items() if r.electricity and r.electricity.provenance == "measured"}
    billed = sorted(kwh)
    coords = _home_coords(s, who.profile_id)
    cdd = monthly_cdd(*coords, billed) if coords and billed else {}
    k_bills = sensitivity([(cdd[p], kwh[p]) for p in billed if p in cdd])
    home = load_home(s, who.profile_id)
    for i, period in enumerate(billed[1:], start=1):
        y, m = (int(x) for x in period.split("-"))
        last_year = f"{y - 1}-{m:02d}"
        base_p, base_kind = (last_year, "same month last year") if last_year in kwh else (billed[i - 1], "previous bill")
        mine = [t for t in done if t.category == "electricity" and t.day.startswith(period)]
        claimed = sum(t.est_kg for t in mine) / _grid(date(y, m, 15))
        base, actual = kwh[base_p], kwh[period]
        k = k_bills if k_bills is not None else _cooling_k_from_routine(home, cdd.get(base_p))
        weather = k * (cdd[period] - cdd[base_p]) if k is not None and period in cdd and base_p in cdd else 0.0
        expected = base + weather
        visible = expected - actual
        detail = {"baseline_period": base_p, "baseline_kind": base_kind, "baseline_kwh": base, "bill_kwh": actual,
                  "weather_kwh": round(weather, 1), "expected_kwh": round(expected, 1), "claimed_kwh": round(claimed, 1),
                  "visible_kwh": round(visible, 1), "targets": len(mine), "earned": len(mine) * ppt,
                  "cdd_bill": round(cdd.get(period, 0), 1) if period in cdd else None, "cdd_baseline": round(cdd.get(base_p, 0), 1) if base_p in cdd else None,
                  "weather_source": ("your bills" if k_bills is not None else "your fans and AC routine") if weather else "not available (set a Home address)"}
        wtxt = (f" Weather adjusted the expectation by {detail['weather_kwh']:+} kWh ({detail['cdd_bill']} vs {detail['cdd_baseline']} cooling degree-days above {BASE_C:g} °C)."
                if weather else "")
        facts = (f"Bill month {period}: {actual} kWh. Compared with {base_kind} ({base_p}): {base} kWh.{wtxt} Expected without any action: "
                 f"{detail['expected_kwh']} kWh. Ticked electricity targets claimed {detail['claimed_kwh']} kWh; the bill shows {detail['visible_kwh']} kWh.")
        if claimed < MIN_CLAIM_SHARE * base:
            _drop(s, who, period, "electricity"); _drop(s, who, period, "electricity_verified")
            continue
        if visible >= CLAIM_VISIBLE * claimed:
            _drop(s, who, period, "electricity")
            pts = bonus * len(mine)
            _upsert(s, who, period, "electricity_verified", pts,
                    f"Your {calendar.month_name[m]} bill confirms your ticks: {detail['visible_kwh']} kWh lower than expected "
                    f"({base_kind}{', weather adjusted' if weather else ''}). +{pts} EcoPoints for bill-confirmed targets.", detail, out,
                    facts + f" Result: confirmed, {pts} bonus EcoPoints.")
        else:
            _drop(s, who, period, "electricity_verified")
            shortfall = min(1.0, (claimed - max(visible, 0)) / claimed)
            cut = -round(len(mine) * ppt * shortfall)
            _upsert(s, who, period, "electricity", cut,
                    (f"Your {calendar.month_name[m]} bill was {round(-visible, 1)} kWh higher than expected" if visible < 0 else
                     f"Your {calendar.month_name[m]} bill shows only {round(visible, 1)} kWh less than expected")
                    + f" ({base_kind}{', weather adjusted' if weather else ''}), but your ticked electricity targets claimed about {detail['claimed_kwh']} kWh. "
                    f"{abs(cut)} EcoPoints were taken back. Guests and appliance changes also move bills; tick only what you did and it evens out.",
                    detail, out, facts + f" Result: {abs(cut)} EcoPoints taken back.")

    # ---- cooking gas: a cylinder should last longer when gas-saving targets were ticked ----
    refills = sorted((date.fromisoformat(f.id[11:]), f.quantity) for r in recs.values() for f in r.fuels if f.id.startswith("lpg-refill-"))
    for (d0, kg0), (d1, kg1), (d2, _) in zip(refills, refills[1:], refills[2:]):
        days0, days1 = (d1 - d0).days, (d2 - d1).days
        if days0 <= 0 or days1 <= 0:
            continue
        rate0 = kg0 / days0                                   # kg a day while the previous cylinder lasted
        expected_use = rate0 * days1                          # what this cylinder's days would have used at that rate
        visible = expected_use - kg1                          # kg of gas the cylinder's longer life implies was saved
        mine = [t for t in done if t.category == "cooking_gas" and d1.isoformat() <= t.day < d2.isoformat()]
        claimed = sum(t.est_kg for t in mine) / 2.985          # kg CO2 → kg LPG (fuel_lpg factor)
        key = f"{d1.isoformat()}..{d2.isoformat()}"
        detail = {"previous_cylinder": f"{d0.isoformat()} → {d1.isoformat()}", "previous_days": days0, "this_cylinder": key.replace("..", " → "),
                  "this_days": days1, "kg_per_day_before": round(rate0, 3), "expected_kg": round(expected_use, 2), "cylinder_kg": kg1,
                  "claimed_kg": round(claimed, 2), "visible_kg": round(visible, 2), "targets": len(mine), "earned": len(mine) * ppt}
        facts = (f"Previous cylinder: {kg0} kg lasted {days0} days. This cylinder: {kg1} kg lasted {days1} days. At the earlier rate these "
                 f"{days1} days would have used {detail['expected_kg']} kg. Ticked gas targets claimed {detail['claimed_kg']} kg; the refills show "
                 f"{detail['visible_kg']} kg.")
        if claimed < MIN_CLAIM_SHARE * expected_use:
            _drop(s, who, key, "gas"); _drop(s, who, key, "gas_verified")
            continue
        if visible >= CLAIM_VISIBLE * claimed:
            _drop(s, who, key, "gas")
            pts = bonus * len(mine)
            _upsert(s, who, key, "gas_verified", pts, f"Your cylinder lasted {days1} days instead of about {round(kg1 / rate0)}: "
                    f"that confirms your gas-saving ticks. +{pts} EcoPoints.", detail, out, facts + f" Result: confirmed, {pts} bonus EcoPoints.")
        else:
            _drop(s, who, key, "gas_verified")
            cut = -round(len(mine) * ppt * min(1.0, (claimed - max(visible, 0)) / claimed))
            _upsert(s, who, key, "gas", cut, f"Your ticked gas targets claimed about {detail['claimed_kg']} kg of LPG, but the cylinder lasted "
                    f"{days1} days, about what the previous one's pace predicts. {abs(cut)} EcoPoints were taken back. Guests and festivals "
                    "also use more gas; tick only what you did.", detail, out, facts + f" Result: {abs(cut)} EcoPoints taken back.")
    s.commit()
    return out


@router.get("/alerts")
def alerts(who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        run_checks(s, who)
        rows = s.exec(select(PointAdjustment).where(PointAdjustment.profile_id == who.profile_id).order_by(PointAdjustment.created_at.desc())).all()
        return {"alerts": [{"id": a.id, "period": a.period, "category": a.category, "points": a.points, "reason": a.reason,
                            "detail": json.loads(a.detail_json), "seen": a.seen} for a in rows]}


@router.post("/alerts/{alert_id}/seen")
def alert_seen(alert_id: int, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        a = s.get(PointAdjustment, alert_id)
        if a is None or a.profile_id != who.profile_id:
            raise HTTPException(status_code=404, detail="not found")
        a.seen = True
        s.add(a)
        s.commit()
    return {"seen": alert_id}


# ---------- quiet AI personalisation of daily targets ----------

_AI_CACHE: dict[str, dict] = {}


@router.get("/targets/ai")
def targets_ai(day: Optional[date] = None, who: Principal = Depends(current_user)) -> dict:
    """Order today's suggestions for this person and add a few words each. Uses Gemini → Groq → OpenRouter when AI is
    on; falls back to the engine's order. Learns from history: what they choose, what they finish, what the bills confirmed."""
    from app.ai.config import ai_enabled
    from app.ai.explain import _numbers
    from app.ai.providers import AllProvidersFailed, generate
    from app.api.me import _targets_view
    day = day or date.today()
    with session() as s:
        view = _targets_view(s, who, day)
        since = (day - timedelta(days=30)).isoformat()
        hist = [r for r in s.exec(select(DailyTarget).where(DailyTarget.profile_id == who.profile_id)).all() if r.day >= since]
        cuts = s.exec(select(PointAdjustment).where(PointAdjustment.profile_id == who.profile_id)).all()
    sugg = view["suggestions"]
    keys = [x["target_key"] for x in sugg]
    with session() as s:
        ai_ok = _ai_on(s, who)
    if not sugg or not ai_ok:
        return {"order": keys, "notes": {}, "source": "engine"}
    stats = {}
    for r in hist:
        st = stats.setdefault(r.habit_id, {"chosen": 0, "done": 0})
        st["chosen"] += 1
        st["done"] += int(r.completed)
    facts = json.dumps({"suggestions": [{"key": x["target_key"], "label": x["label"], "category": x["category"]} for x in sugg],
                        "last_30_days": stats, "bill_checks_failed_for": sorted({c.category for c in cuts})}, sort_keys=True)
    ck = hashlib.sha256(f"{who.profile_id}:{day}:{facts}".encode()).hexdigest()
    if ck in _AI_CACHE:
        return _AI_CACHE[ck]
    prompt = ("Order these daily climate actions for this person, most useful first, favouring ones they actually finish and "
              "avoiding categories where their bill checks failed unless the action is concrete. For each key give a reason of at "
              "most 8 words, friendly, no numbers. Reply as JSON {\"order\": [keys], \"notes\": {key: reason}}. Data: " + facts)
    try:
        text, provider = generate(prompt, json_mode=True)
        data = json.loads(text.strip().removeprefix("```json").removesuffix("```"))
        order = [k for k in data.get("order", []) if k in keys]
        order += [k for k in keys if k not in order]
        notes = {k: str(v)[:70] for k, v in (data.get("notes") or {}).items() if k in keys and not _numbers(str(v))}
        out = {"order": order, "notes": notes, "source": provider}
    except (AllProvidersFailed, ValueError, AttributeError, TypeError):
        out = {"order": keys, "notes": {}, "source": "engine"}
    _AI_CACHE[ck] = out
    return out
