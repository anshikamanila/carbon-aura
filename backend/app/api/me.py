"""Personal mode for the signed-in user: dashboard windows, common routes, journeys, inputs, daily targets,
EcoPoints / EcoGarden and the what-if simulator. Every figure comes from the deterministic engine."""
import json
from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlmodel import select

from app.auth import Principal, current_user
from app.data.loader import load_actions, load_factors
from app.data.seed import HABITS, clear_profile, sample_inputs, seed_routes
from app.db import DailyTarget, JourneyLog, MonthlyRecord, PngReading, RouteDoc, session
from app.engine.dashboard import View, personal_window, previous, window
from app.engine.personal import ElectricityInput, FuelInput, PersonalInputs, WasteInput, personal_footprint
from app.engine.rewards import DayTargets, garden, points, suggest
from app.engine.routes import Leg, LogEntry, RouteBook, journeys_between, routes_to_trips
from app.engine.scenario import Change, apply_scenario

router = APIRouter(prefix="/api/me")
Provenance = Literal["measured", "entered", "assumed"]


# ---------- loading the user's data ----------

def _records(s, pid: int) -> dict[str, PersonalInputs]:
    rows = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == pid).order_by(MonthlyRecord.period)).all()
    return {r.period: PersonalInputs.model_validate_json(r.inputs_json) for r in rows}


def _book(s, pid: int) -> RouteBook:
    d = s.exec(select(RouteDoc).where(RouteDoc.profile_id == pid)).first()
    return RouteBook.model_validate_json(d.routes_json) if d else RouteBook()


def _log(s, pid: int) -> list[LogEntry]:
    rows = s.exec(select(JourneyLog).where(JourneyLog.profile_id == pid)).all()
    return [LogEntry(day=r.day, route_id=r.route_id, status=r.status,
                     legs=[Leg.model_validate(x) for x in json.loads(r.legs_json or "[]")] or None) for r in rows]


def _habits() -> dict:
    return json.loads(HABITS.read_text(encoding="utf-8"))


def _today(day: Optional[date]) -> date:
    return day or date.today()


# ---------- dashboard ----------

@router.get("/dashboard")
def dashboard(view: View = "daily", day: Optional[date] = None, who: Principal = Depends(current_user)) -> dict:
    day = _today(day)
    factors = load_factors()
    with session() as s:
        recs, book, log = _records(s, who.profile_id), _book(s, who.profile_id), _log(s, who.profile_id)
        from app.api.home import checkin_fn
        checks = checkin_fn(s, who.profile_id)
    w = window(view, day)
    cur = personal_window(w, recs, book, log, factors, checkins=checks)
    trend, pw = [], w
    for _ in range(6):   # the six windows before this one, oldest first, for small trend lines
        pw = previous(pw)
        r = personal_window(pw, recs, book, log, factors, checkins=checks)
        trend.insert(0, {"label": pw.label, "start": pw.start, "total_kg": r.total_kg,
                         "by_category": {c.key: c.kg for c in r.categories}})
    prev = trend[-1]
    nonzero = [t["total_kg"] for t in trend if t["total_kg"] > 0]
    baseline = sum(nonzero) / len(nonzero) if nonzero else None
    return {
        "has_data": bool(recs) or bool(book.routes) or checks is not None,
        "is_sample": who.is_sample,
        "current": cur.model_dump(mode="json"),
        "previous": prev,
        "baseline_kg": baseline,
        "baseline_note": f"average of the previous {len(nonzero)} {view} windows with data" if nonzero else "no earlier data",
        "trend": trend,
    }


# ---------- common routes and journeys ----------

@router.get("/routes")
def get_routes(who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        return _book(s, who.profile_id).model_dump(mode="json")


@router.put("/routes")
def put_routes(book: RouteBook, who: Principal = Depends(current_user)) -> dict:
    # Privacy: keep saved places to ~1 km (2 decimals); road distances barely change, the exact home is never stored.
    for pl in book.places:
        if pl.lat is not None and pl.lon is not None:
            pl.lat, pl.lon = round(pl.lat, 2), round(pl.lon, 2)
    known = {f.id: f for f in load_factors()}
    for r in book.routes:
        if not r.outbound:
            raise HTTPException(status_code=422, detail=f"{r.name}: add at least one leg")
        for leg in r.outbound + (r.return_legs or []):
            if leg.mode not in ("walk", "cycle"):
                f = known.get(leg.factor_id or "")
                if f is None or not f.unit.endswith("km"):
                    raise HTTPException(status_code=422, detail=f"{r.name}: choose a vehicle type for the {leg.mode} leg")
    if len({r.id for r in book.routes}) != len(book.routes):
        raise HTTPException(status_code=422, detail="route ids must be unique")
    with session() as s:
        d = s.exec(select(RouteDoc).where(RouteDoc.profile_id == who.profile_id)).first() or RouteDoc(profile_id=who.profile_id, routes_json="")
        d.routes_json = book.model_dump_json()
        s.add(d)
        s.commit()
    return {"saved": len(book.routes)}


@router.get("/journeys")
def get_journeys(start: date, end: date, who: Principal = Depends(current_user)) -> dict:
    if (end - start).days > 62:
        raise HTTPException(status_code=422, detail="ask for at most two months at a time")
    with session() as s:
        book, log = _book(s, who.profile_id), _log(s, who.profile_id)
    js = journeys_between(book, start, end, log, load_factors())
    return {"journeys": [j.model_dump(mode="json") for j in js]}


class JourneyIn(BaseModel):
    day: date
    route_id: str
    status: Literal["expected", "confirmed", "corrected", "not_taken"]   # 'expected' removes the log entry
    legs: Optional[list[Leg]] = None


@router.post("/journeys")
def log_journey(j: JourneyIn, who: Principal = Depends(current_user)) -> dict:
    if j.day > date.today() and j.status != "not_taken":
        raise HTTPException(status_code=422, detail="you can only confirm or correct journeys that have happened")
    with session() as s:
        if j.route_id not in {r.id for r in _book(s, who.profile_id).routes}:
            raise HTTPException(status_code=404, detail="unknown route")
        if j.status == "corrected" and not j.legs:
            raise HTTPException(status_code=422, detail="a correction needs the legs actually used")
        for row in s.exec(select(JourneyLog).where(JourneyLog.profile_id == who.profile_id, JourneyLog.day == j.day.isoformat(),
                                                   JourneyLog.route_id == j.route_id)):
            s.delete(row)
        if j.status != "expected":
            s.add(JourneyLog(profile_id=who.profile_id, day=j.day.isoformat(), route_id=j.route_id, status=j.status,
                             legs_json=json.dumps([l.model_dump() for l in j.legs or []])))
        s.commit()
        book, log = _book(s, who.profile_id), _log(s, who.profile_id)
    day = journeys_between(book, j.day, j.day, log, load_factors())
    return {"day": j.day, "journeys": [x.model_dump(mode="json") for x in day]}


# ---------- inputs ----------

def _upsert_month(s, pid: int, period: str, mutate) -> PersonalInputs:
    rec = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == pid, MonthlyRecord.period == period)).first()
    inputs = PersonalInputs.model_validate_json(rec.inputs_json) if rec else PersonalInputs(period=period)
    mutate(inputs)
    if rec is None:
        rec = MonthlyRecord(profile_id=pid, period=period, inputs_json="", is_sample=False)
    rec.inputs_json = inputs.model_dump_json()
    s.add(rec)
    s.commit()
    return inputs


@router.get("/inputs")
def get_inputs(who: Principal = Depends(current_user)) -> dict:
    factors = load_factors()
    with session() as s:
        rows = s.exec(select(MonthlyRecord).where(MonthlyRecord.profile_id == who.profile_id).order_by(MonthlyRecord.period.desc())).all()
        png = s.exec(select(PngReading).where(PngReading.profile_id == who.profile_id).order_by(PngReading.period.desc())).all()
    months = []
    for r in rows:
        inp = PersonalInputs.model_validate_json(r.inputs_json)
        fp = personal_footprint(inp, factors)
        months.append({"period": r.period, "is_sample": r.is_sample, "inputs": inp.model_dump(),
                       "total_kg": fp.all.total_kg, "lines": [{"id": l.activity_id, "kg": l.kg, "formula": l.formula,
                                                              "provenance": l.provenance, "quality": l.factor.quality,
                                                              "source": l.factor.source_name, "url": l.factor.source_url}
                                                             for l in fp.lines]})
    return {"months": months, "png": [{"period": p.period, "scm": p.scm, "provenance": p.provenance} for p in png],
            "png_note": "PNG uses 1.9 kg CO2 per SCM (the unit on PNG bills). That factor is flagged unverified until its source is checked; an IPCC cross-check gives about 1.86."}


class ElectricityIn(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    kwh: float = Field(ge=0, le=100000)
    provenance: Provenance = "measured"
    bill_amount_inr: Optional[float] = Field(default=None, ge=0)
    replace: bool = False


@router.post("/inputs/electricity")
def add_electricity(b: ElectricityIn, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        cur = _records(s, who.profile_id).get(b.period)
        if cur and cur.electricity and not b.replace:
            raise HTTPException(status_code=409, detail=f"{b.period} already has {cur.electricity.kwh:g} kWh "
                                                        f"({cur.electricity.provenance}). Replace it?")
        def m(i: PersonalInputs):
            i.electricity = ElectricityInput(kwh=b.kwh, provenance=b.provenance, bill_amount_inr=b.bill_amount_inr)
        _upsert_month(s, who.profile_id, b.period, m)
    return {"saved": b.period}


class LpgIn(BaseModel):
    day: date
    kg: float = Field(gt=0, le=100)
    provenance: Provenance = "entered"


@router.post("/inputs/lpg-refill")
def add_lpg(b: LpgIn, who: Principal = Depends(current_user)) -> dict:
    """A refill is counted in the month it was bought (said in the record id); the same refill twice is refused."""
    period, fid = b.day.strftime("%Y-%m"), f"lpg-refill-{b.day.isoformat()}"
    with session() as s:
        cur = _records(s, who.profile_id).get(period)
        if cur and any(f.id == fid for f in cur.fuels):
            raise HTTPException(status_code=409, detail=f"A refill on {b.day.isoformat()} is already recorded.")
        def m(i: PersonalInputs):
            i.fuels.append(FuelInput(id=fid, factor_id="fuel_lpg", quantity=b.kg, provenance=b.provenance))
        _upsert_month(s, who.profile_id, period, m)
    return {"saved": fid}


class PngIn(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    scm: float = Field(ge=0, le=10000)
    provenance: Provenance = "measured"
    replace: bool = False


@router.post("/inputs/png")
def add_png(b: PngIn, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        row = s.exec(select(PngReading).where(PngReading.profile_id == who.profile_id, PngReading.period == b.period)).first()
        if row and not b.replace:
            raise HTTPException(status_code=409, detail=f"{b.period} already has {row.scm:g} SCM. Replace it?")
        row = row or PngReading(profile_id=who.profile_id, period=b.period, scm=0)
        row.scm, row.provenance = b.scm, b.provenance
        s.add(row)
        s.commit()
        # Also a fuel line in the month's record, so the footprint, history, what-if and reports include it.
        def m(i: PersonalInputs):
            i.fuels = [f for f in i.fuels if f.id != "png"] + [FuelInput(id="png", factor_id="fuel_png", quantity=b.scm, provenance=b.provenance)]
        _upsert_month(s, who.profile_id, b.period, m)
    return {"saved": b.period}


class WasteIn(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    kg: float = Field(ge=0, le=5000)
    provenance: Provenance = "assumed"


@router.post("/inputs/waste")
def add_waste(b: WasteIn, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        def m(i: PersonalInputs):
            i.waste = WasteInput(kg=b.kg, provenance=b.provenance)
        _upsert_month(s, who.profile_id, b.period, m)
    return {"saved": b.period}


class RemoveIn(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    field: Literal["electricity", "waste", "fuel", "png"]
    fuel_id: str = ""


@router.post("/inputs/remove")
def remove_input(b: RemoveIn, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        if b.field == "png":
            for row in s.exec(select(PngReading).where(PngReading.profile_id == who.profile_id, PngReading.period == b.period)):
                s.delete(row)
            s.commit()
            if b.period in _records(s, who.profile_id):
                _upsert_month(s, who.profile_id, b.period, lambda i: setattr(i, "fuels", [f for f in i.fuels if f.id != "png"]))
            return {"removed": "png"}
        if b.period not in _records(s, who.profile_id):
            raise HTTPException(status_code=404, detail="no record for that month")
        def m(i: PersonalInputs):
            if b.field == "electricity":
                i.electricity = None
            elif b.field == "waste":
                i.waste = None
            else:
                i.fuels = [f for f in i.fuels if f.id != b.fuel_id]
        _upsert_month(s, who.profile_id, b.period, m)
    return {"removed": b.field}


@router.post("/load-sample")
def load_sample(who: Principal = Depends(current_user)) -> dict:
    """Fill an EMPTY profile with the sample months and routes, marked SAMPLE, so a new user can explore."""
    with session() as s:
        if _records(s, who.profile_id) or _book(s, who.profile_id).routes:
            raise HTTPException(status_code=409, detail="You already have data; sample data is only for empty accounts.")
        _, recs = sample_inputs()
        for r in recs:
            s.add(MonthlyRecord(profile_id=who.profile_id, period=r.period, inputs_json=r.model_dump_json(), is_sample=True))
        s.commit()
        seed_routes(s, who.profile_id)
    return {"loaded": len(recs)}


@router.post("/clear")
def clear(who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        clear_profile(s, who.profile_id)
    return {"cleared": True}


# ---------- daily targets, EcoPoints, EcoGarden ----------

def _day_rows(s, pid: int, day: date) -> list[DailyTarget]:
    return s.exec(select(DailyTarget).where(DailyTarget.profile_id == pid, DailyTarget.day == day.isoformat())).all()


def _points(s, pid: int, today: date, rules: dict):
    rows = s.exec(select(DailyTarget).where(DailyTarget.profile_id == pid)).all()
    days: dict[str, list[DailyTarget]] = {}
    for r in rows:
        days.setdefault(r.day, []).append(r)
    p = points([DayTargets(day=d, total=len(v), completed=sum(x.completed for x in v)) for d, v in days.items()], today, rules)
    from app.db import PointAdjustment
    adj = s.exec(select(PointAdjustment).where(PointAdjustment.profile_id == pid)).all()
    if adj:
        p.total = max(0, p.total + sum(a.points for a in adj))
        p.breakdown = [f"{a.period}: {a.points} (bill check, {a.category})" for a in adj] + p.breakdown
    return p


def _targets_view(s, who: Principal, day: date) -> dict:
    h = _habits()
    factors = load_factors()
    recs, book, log = _records(s, who.profile_id), _book(s, who.profile_id), _log(s, who.profile_id)
    today = personal_window(window("daily", day), recs, book, log, factors)
    recent: dict[str, int] = {}
    for r in s.exec(select(DailyTarget).where(DailyTarget.profile_id == who.profile_id, DailyTarget.completed == True)):  # noqa: E712
        if (day - timedelta(days=7)).isoformat() <= r.day < day.isoformat():
            recent[r.habit_id] = recent.get(r.habit_id, 0) + 1
    sugg = suggest(day, today, book, log, h, {a.id: a for a in load_actions()[0]}, factors, recent)
    rows = _day_rows(s, who.profile_id, day)
    p = _points(s, who.profile_id, day, h["rules"])
    return {
        "day": day, "rules": h["rules"], "note": h["_note"],
        "suggestions": [x.model_dump() for x in sugg],
        "selected": [{"id": r.id, "target_key": r.target_key, "habit_id": r.habit_id, "label": r.label, "category": r.category,
                      "est_kg": r.est_kg, "completed": r.completed} for r in rows],
        "points": p.model_dump(), "garden": garden(p.total, h["garden_stages"]).model_dump(), "stages": h["garden_stages"],
    }


@router.get("/targets")
def get_targets(day: Optional[date] = None, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        return _targets_view(s, who, _today(day))


class ChooseIn(BaseModel):
    day: date
    target_keys: list[str]


@router.put("/targets")
def choose_targets(b: ChooseIn, who: Principal = Depends(current_user)) -> dict:
    h = _habits()
    lo, hi = h["rules"]["min_targets"], h["rules"]["max_targets"]
    keys = list(dict.fromkeys(b.target_keys))
    if not lo <= len(keys) <= hi:
        raise HTTPException(status_code=422, detail=f"Choose {lo} to {hi} targets.")
    with session() as s:
        view = _targets_view(s, who, b.day)
        by_key = {x["target_key"]: x for x in view["suggestions"]}
        kept = {r.target_key: r for r in _day_rows(s, who.profile_id, b.day)}
        unknown = [k for k in keys if k not in by_key and k not in kept]
        if unknown:
            raise HTTPException(status_code=422, detail=f"not suggested for this day: {unknown}")
        for k, r in kept.items():
            if k not in keys:
                s.delete(r)
        for k in keys:
            if k in kept:
                continue
            x = by_key[k]
            s.add(DailyTarget(profile_id=who.profile_id, day=b.day.isoformat(), target_key=k, habit_id=x["habit_id"],
                              label=x["label"], category=x["category"], est_kg=x["est_kg"]))
        s.commit()
        return _targets_view(s, who, b.day)


class CompleteIn(BaseModel):
    completed: bool = True


@router.post("/targets/{target_id}/complete")
def complete_target(target_id: int, b: CompleteIn, who: Principal = Depends(current_user)) -> dict:
    with session() as s:
        row = s.get(DailyTarget, target_id)
        if row is None or row.profile_id != who.profile_id:
            raise HTTPException(status_code=404, detail="target not found")
        if date.fromisoformat(row.day) > date.today():
            raise HTTPException(status_code=422, detail="you can tick off a target on its day, not before")
        before = _points(s, who.profile_id, date.fromisoformat(row.day), _habits()["rules"]).total
        row.completed = b.completed
        s.add(row)
        s.commit()
        view = _targets_view(s, who, date.fromisoformat(row.day))
    view["points_delta"] = view["points"]["total"] - before
    return view


# ---------- what-if simulator ----------

class WhatIf(BaseModel):
    changes: list[Change] = []
    months: int = Field(default=6, ge=1, le=24)
    tariff_inr_per_kwh: Optional[float] = Field(default=None, gt=0)
    lpg_inr_per_kg: Optional[float] = Field(default=None, gt=0)


@router.get("/whatif/base")
def whatif_base(who: Principal = Depends(current_user)) -> dict:
    """What the simulator can change: the user's trips (from routes when they have any) and latest quantities."""
    with session() as s:
        recs, book = _records(s, who.profile_id), _book(s, who.profile_id)
    if not recs:
        return {"has_data": False}
    latest = recs[max(recs)]
    trips = routes_to_trips(book) if book.routes else latest.trips
    _, prices = load_actions()
    return {"has_data": True, "period": latest.period, "trips": [t.model_dump() for t in trips],
            "trips_from": "routes" if book.routes else "monthly record",
            "kwh": latest.electricity.kwh if latest.electricity else 0,
            "lpg_kg": sum(f.quantity for f in latest.fuels if f.factor_id == "fuel_lpg"),
            "waste_kg": latest.waste.kg if latest.waste else 0, "prices": prices}


@router.post("/whatif")
def whatif(q: WhatIf, who: Principal = Depends(current_user)) -> dict:
    factors = load_factors()
    with session() as s:
        recs, book = _records(s, who.profile_id), _book(s, who.profile_id)
    if not recs:
        raise HTTPException(status_code=404, detail="add at least one month of inputs first")
    _, prices = load_actions()
    tariff = q.tariff_inr_per_kwh or prices["tariff_inr_per_kwh"]["value"]
    lpg_price = q.lpg_inr_per_kg or prices["lpg_inr_per_kg"]["value"]
    series = []
    for period in sorted(recs)[-q.months:]:
        base = recs[period].model_copy(deep=True)
        if book.routes:
            base.trips = routes_to_trips(book)
        try:
            prop = apply_scenario(base, q.changes)
        except (KeyError, ValueError) as e:
            raise HTTPException(status_code=422, detail=f"bad change: {e}")
        b, p = personal_footprint(base, factors), personal_footprint(prop, factors)
        kwh_b = base.electricity.kwh if base.electricity else 0
        kwh_p = prop.electricity.kwh if prop.electricity else 0
        lpg_b = sum(f.quantity for f in base.fuels if f.factor_id == "fuel_lpg")
        lpg_p = sum(f.quantity for f in prop.fuels if f.factor_id == "fuel_lpg")
        series.append({"period": period, "baseline_kg": b.all.total_kg, "proposed_kg": p.all.total_kg,
                       "baseline_low": b.all.low, "baseline_high": b.all.high, "proposed_low": p.all.low, "proposed_high": p.all.high,
                       "by_category": {c.category: c.kg for c in b.all.by_category},
                       "proposed_by_category": {c.category: c.kg for c in p.all.by_category},
                       "rupees_saved": (kwh_b - kwh_p) * tariff + (lpg_b - lpg_p) * lpg_price})
    tb = sum(x["baseline_kg"] for x in series)
    tp = sum(x["proposed_kg"] for x in series)
    return {
        "series": series, "baseline_kg": tb, "proposed_kg": tp, "saved_kg": tb - tp,
        "saved_pct": (tb - tp) / tb if tb else 0.0, "rupees_saved": sum(x["rupees_saved"] for x in series),
        "trips_from": "routes" if book.routes else "monthly records",
        "assumptions": [
            f"Each month is recomputed with the changes applied to a copy of that month's inputs; savings are never added up change by change.",
            f"Travel uses {'your common routes as a weekly schedule (exceptions and corrections are not included here)' if book.routes else 'the trips in each monthly record'}.",
            f"₹ saved covers electricity at ₹{tariff:g}/kWh and LPG at ₹{lpg_price:g}/kg"
            f"{' (placeholder prices)' if not (q.tariff_inr_per_kwh and q.lpg_inr_per_kg) else ''}; fares and fuel for travel are not estimated.",
            "Changes to electricity, gas and waste are your own what-if percentages, not measured savings.",
        ],
    }


# ---------- what-if → target, today's journey swaps, coach ----------

class AddTarget(BaseModel):
    day: date
    key: str = Field(min_length=1, max_length=120)
    label: str = Field(min_length=3, max_length=160)
    category: Literal["travel", "electricity", "cooking_gas", "waste"]
    est_kg: float = Field(ge=0, le=1000)


@router.post("/targets/add")
def add_target(b: AddTarget, who: Principal = Depends(current_user)) -> dict:
    """Turn a what-if (today's swap, a ranked action) into one of today's targets. Same points rules as the rest."""
    if b.day != date.today():
        raise HTTPException(status_code=422, detail="Targets can be added for today only.")
    mx = _habits()["rules"]["max_targets"]
    with session() as s:
        rows = _day_rows(s, who.profile_id, b.day)
        if any(r.target_key == b.key for r in rows):
            raise HTTPException(status_code=409, detail="That is already one of today's targets.")
        if len(rows) >= mx:
            raise HTTPException(status_code=409, detail=f"You already have {mx} targets today. Finish or change one first.")
        s.add(DailyTarget(profile_id=who.profile_id, day=b.day.isoformat(), target_key=b.key, habit_id="whatif",
                          label=b.label, category=b.category, est_kg=b.est_kg))
        s.commit()
        return _targets_view(s, who, b.day)


@router.get("/whatif/today")
def whatif_today(day: Optional[date] = None, who: Principal = Depends(current_user)) -> dict:
    """Today's scheduled journeys, each with the engine's figure for every other way of making the same trip."""
    from app.engine.rewards import _route_journey_kg
    day = _today(day)
    factors = load_factors()
    with session() as s:
        book, log = _book(s, who.profile_id), _log(s, who.profile_id)
    modes = {"walk": None, "cycle": None, "bus": "bus_intracity", "metro": "metro_india", "auto": "auto_cng",
             "two_wheeler": "twowheeler_motorcycle_lt125", "cab": "car_petrol_hatchback_lt1400", "car": "car_petrol_hatchback_lt1400"}
    out = []
    routes = {r.id: r for r in book.routes}
    for j in journeys_between(book, day, day, log, factors):
        if j.status in ("exception", "not_taken"):
            continue
        r = routes[j.route_id]
        km = sum(l.km for l in r.outbound)
        current = "+".join(sorted({l.mode for l in r.outbound if l.mode not in ("walk", "cycle")})) or "walk"
        options = []
        for mode, fid in modes.items():
            kgv = _route_journey_kg(book, r.id, day, [Leg(mode=mode, factor_id=fid, km=km)], factors)
            options.append({"mode": mode, "kg": kgv, "saved_kg": j.kg - kgv})
        out.append({"route_id": r.id, "name": r.name, "km": km, "status": j.status, "current_mode": current, "kg": j.kg,
                    "options": sorted(options, key=lambda o: o["kg"])})
    return {"day": day, "journeys": out,
            "note": "Same distance each way, there and back, recomputed by the engine. Walking and cycling burn no fuel. "
                    "Factors use a typical vehicle class per mode."}


_COACH_CACHE: dict[str, tuple[str, str]] = {}    # facts → (AI text, provider); the same facts never pay twice


@router.get("/coach")
def coach(ai: bool = True, who: Principal = Depends(current_user)) -> dict:
    """Projection + what would help most. The numbers come from the engine; an LLM (if AI_ENABLED) only phrases them,
    and its answer is rejected if it states any number that is not in the facts it was given."""
    from app.ai.config import ai_enabled
    from app.ai.explain import _numbers
    from app.ai.providers import AllProvidersFailed, generate
    from app.engine.actions import Prices, rank_actions
    factors = load_factors()
    with session() as s:
        recs = _records(s, who.profile_id)
    if not recs:
        return {"has_data": False}
    months = sorted(recs)[-6:]
    totals = [personal_footprint(recs[m], factors).all.total_kg for m in months]
    last3 = totals[-3:]
    proj = sum(last3) / len(last3)
    trend = (totals[-1] - totals[0]) / totals[0] if len(totals) > 1 and totals[0] else 0.0
    latest = personal_footprint(recs[months[-1]], factors).all
    lib, prices = load_actions()
    ranked = rank_actions(recs[months[-1]], list(lib), Prices(tariff_inr_per_kwh=prices["tariff_inr_per_kwh"]["value"],
                                                               lpg_inr_per_kg=prices["lpg_inr_per_kg"]["value"]), factors)[:3]
    top = [{"id": a.id, "label": a.label, "kg_year": round(a.co2_saved_kg_year, 1), "kg_day": round(a.co2_saved_kg_year / 365, 2),
            "effort": a.effort} for a in ranked]
    biggest = latest.biggest_source.category if latest.biggest_source else None
    facts = (f"Projected next month: {proj:.1f} kg (average of the last {len(last3)} months; range {min(last3):.1f} to {max(last3):.1f} kg). "
             f"Change over the last {len(totals)} months: {trend * 100:.0f}%. Biggest source: {biggest}. "
             + " ".join(f"Action {i + 1}: {a['label']}, saves {a['kg_year']} kg a year ({a['effort']} effort)." for i, a in enumerate(top)))
    template = (f"Next month looks like about {proj:.1f} kg if things stay as they are. "
                + (f"The quickest win is '{top[0]['label']}' ({top[0]['kg_year']} kg a year)." if top else ""))
    text, source = template, "template"
    from app.db import User
    with session() as s:
        u = s.get(User, who.user_id)
        ai = ai and not (u and u.ai_off)        # the person can switch AI off in Settings
    if ai and ai_enabled() and facts in _COACH_CACHE:
        text, source = _COACH_CACHE[facts]
    elif ai and ai_enabled():
        prompt = ("You are a friendly carbon coach for an Indian student. Using ONLY these facts, write 2-3 short sentences: "
                  "where next month is heading and which one or two actions would help most and why. Do not add any number "
                  "that is not in the facts. Facts: " + facts)
        try:
            answer, provider = generate(prompt)
            stray = _numbers(answer) - _numbers(facts)
            if not stray:
                text, source = answer.strip(), provider
                _COACH_CACHE[facts] = (text, source)
        except AllProvidersFailed:
            pass
    return {"has_data": True, "projection_kg": proj, "range_kg": [min(last3), max(last3)], "trend_pct": trend,
            "months": [{"period": m, "kg": t} for m, t in zip(months, totals)], "top_actions": top, "biggest": biggest,
            "text": text, "source": source, "ai_available": ai_enabled() and ai,
            "note": "Projection = average of your last 3 months (statistics, not AI). Actions are ranked by the engine; "
                    + ("the wording is AI-written and checked against the engine's numbers." if source != "template" else "AI phrasing is off, so this is a plain summary.")}


# ---------- observed impact (measured bills only) ----------

@router.get("/impact")
def impact(who: Principal = Depends(current_user)) -> dict:
    """What the user's own bills show changed: the earliest billed months against the latest (up to three each, never
    overlapping), using only
    MEASURED electricity readings, plus the whole-footprint change from the engine. An observed change, not proof that
    any action caused it (season, guests and weather also move bills)."""
    from app.engine.lookup import factor_for
    factors = load_factors()
    with session() as s:
        recs = _records(s, who.profile_id)
        done = len(s.exec(select(DailyTarget).where(DailyTarget.profile_id == who.profile_id, DailyTarget.completed == True)).all())  # noqa: E712
    measured = [(p, r.electricity.kwh) for p, r in sorted(recs.items()) if r.electricity and r.electricity.provenance == "measured"]
    out: dict = {"has_data": len(measured) >= 4, "is_sample": who.is_sample, "targets_completed": done,
                 "measured_months": len(measured), "months": len(recs)}
    if len(measured) < 4:
        out["note"] = "Needs at least four months of measured electricity bills to compare."
        return out
    h = min(3, len(measured) // 2)                 # earliest vs latest months, never overlapping
    first, last = measured[:h], measured[-h:]
    def kg(rows):
        return sum(k * factor_for(factors, "grid_india", date(int(p[:4]), int(p[5:]), 15)).factor.value for p, k in rows) / len(rows)
    fk, lk = sum(k for _, k in first) / h, sum(k for _, k in last) / h
    tot = {p: personal_footprint(r, factors).all.total_kg for p, r in recs.items()}
    ps = sorted(tot)
    ht = min(3, len(ps) // 2)
    tf, tl = sum(tot[p] for p in ps[:ht]) / ht, sum(tot[p] for p in ps[-ht:]) / ht
    out.update({
        "first_period": f"{first[0][0]} to {first[-1][0]}", "last_period": f"{last[0][0]} to {last[-1][0]}", "months_compared": h,
        "kwh_first": fk, "kwh_last": lk, "kwh_change_pct": (lk - fk) / fk if fk else 0.0,
        "electricity_kg_first": kg(first), "electricity_kg_last": kg(last),
        "footprint_kg_first": tf, "footprint_kg_last": tl, "footprint_change_pct": (tl - tf) / tf if tf else 0.0,
        "note": "Averages per month from your own bills (measured) and the engine. An observed change, not proof of cause: "
                "season, guests and weather also move bills.",
    })
    return out



# ---------- privacy: AI switch, export, delete ----------

class PrivacyIn(BaseModel):
    ai_off: bool


@router.get("/privacy")
def get_privacy(who: Principal = Depends(current_user)) -> dict:
    from app.ai.config import ai_enabled
    from app.db import User
    with session() as s:
        u = s.get(User, who.user_id)
    return {"ai_off": bool(u.ai_off), "ai_available": ai_enabled(),
            "sent_to_ai": "Only numbers and habit names (no name, email or address) for the coach, target order and bill-check wording. "
                          "Bill photos only if you use photo scan.",
            "stored": "Your email, name, a hashed password, monthly bills and refills, routes and saved places (rounded to about 1 km), "
                      "check-in minutes and hours, targets and points."}


@router.put("/privacy")
def put_privacy(b: PrivacyIn, who: Principal = Depends(current_user)) -> dict:
    from app.db import User
    with session() as s:
        u = s.get(User, who.user_id)
        u.ai_off = b.ai_off
        s.add(u)
        s.commit()
    return {"ai_off": b.ai_off}


@router.get("/export")
def export(who: Principal = Depends(current_user)) -> dict:
    """Everything stored about this person, as JSON (no password or token hashes)."""
    from app.db import CheckIn, HomeProfile, ImportedBill, PointAdjustment, RouteDoc, User
    with session() as s:
        u = s.get(User, who.user_id)
        pid = who.profile_id
        rows = lambda model: [r.model_dump(exclude={"profile_id"}) for r in s.exec(select(model).where(model.profile_id == pid)).all()]  # noqa: E731
        return {"exported_at": date.today().isoformat(), "account": {"email": u.email, "name": u.name, "ai_off": u.ai_off,
                "memberships": {k: {"institution": m.institution_name, "role": m.role} for k, m in who.memberships.items()}},
                "monthly_records": rows(MonthlyRecord), "routes": rows(RouteDoc), "journeys": rows(JourneyLog), "home_routine": rows(HomeProfile),
                "check_ins": rows(CheckIn), "daily_targets": rows(DailyTarget), "point_adjustments": rows(PointAdjustment),
                "png_readings": rows(PngReading), "imported_bills": rows(ImportedBill)}


class DeleteIn(BaseModel):
    password: str = Field(min_length=1, max_length=200)


@router.post("/account/delete")
def delete_account(b: DeleteIn, response: Response, who: Principal = Depends(current_user)) -> dict:
    """Delete the account and everything under it. Needs the password. Demo accounts can't be deleted."""
    from app.auth import COOKIE, check_secret
    from app.data.seed import clear_profile
    from app.db import AuthSession, IngestToken, Membership, Profile, User
    with session() as s:
        u = s.get(User, who.user_id)
        if u.is_sample:
            raise HTTPException(status_code=403, detail="Demo accounts can't be deleted.")
        if not check_secret(b.password, u.password_hash):
            raise HTTPException(status_code=403, detail="That password is not right.")
        clear_profile(s, u.profile_id)
        for model in (Membership, AuthSession, IngestToken):
            for r in s.exec(select(model).where(model.user_id == u.id)):
                s.delete(r)
        prof = s.get(Profile, u.profile_id)
        s.delete(u)
        s.commit()
        if prof:
            s.delete(prof)
            s.commit()
    response.delete_cookie(COOKIE, path="/")
    return {"deleted": True}
