"""Daily targets, EcoPoints and the EcoGarden.

Suggestions are ranked by an ESTIMATED saving for today, computed by the engine from the user's own routes and
monthly records. Route swaps use sourced factors; percentage habits reuse the placeholder percentages of the
matching action (unverified). Completing a target earns EcoPoints by fixed app rules (habits.json); it never
changes the recorded footprint and is never presented as a measured saving.

Points are gentle: a missed day only pauses the streak bonus; points are never taken away.
"""
from datetime import date, timedelta
from typing import Iterable, Optional

from pydantic import BaseModel

from app.engine.actions import Action
from app.engine.dashboard import DashboardWindow
from app.engine.emission import fmt
from app.engine.factors import Factor
from app.engine.routes import Journey, Leg, LogEntry, RouteBook, journeys_on


class Suggestion(BaseModel):
    habit_id: str
    target_key: str            # habit id, plus route and leg for route habits (unique per day)
    label: str
    category: str
    est_kg: float              # estimated saving today (kg CO2e); 0 when it cannot be estimated
    basis: str                 # how the estimate was made
    quality: str               # 'sourced factors' or 'placeholder %'
    done_last_7: int = 0


def _fraction(action: Action) -> Optional[float]:
    for c in action.changes:
        if "fraction" in c.params:
            return float(c.params["fraction"])
    return None


def _route_journey_kg(book: RouteBook, route_id: str, day: date, legs: list[Leg], factors: list[Factor]) -> float:
    """Recompute one route's day with replacement legs (as a 'corrected' journey) through the same engine."""
    j = journeys_on(RouteBook(routes=[r for r in book.routes if r.id == route_id]), day,
                    [LogEntry(day=day, route_id=route_id, status="corrected", legs=legs)], factors)
    return j[0].kg if j else 0.0


def suggest(day: date, today: DashboardWindow, book: RouteBook, log: Iterable[LogEntry], habits: dict,
            actions: dict[str, Action], factors: Iterable[Factor], recent_done: dict[str, int], limit: int = 5) -> list[Suggestion]:
    factors, log = list(factors), list(log)
    rules = habits["rules"]
    cat_kg = {c.key: c.kg for c in today.categories}
    journeys: list[Journey] = [j for j in journeys_on(book, day, log, factors) if j.status in ("expected", "confirmed")]
    routes = {r.id: r for r in book.routes}
    out: list[Suggestion] = []

    for h in habits["habits"]:
        if h["kind"] == "action":
            a = actions.get(h["action_id"])
            frac = _fraction(a) if a else None
            base = cat_kg.get(h["category"], 0.0)
            if frac is None or base <= 0:
                continue
            out.append(Suggestion(habit_id=h["id"], target_key=h["id"], label=h["label"], category=h["category"],
                                  est_kg=base * frac, quality="placeholder %",
                                  basis=f"today's {h['category'].replace('_', ' ')} {fmt(round(base, 3))} kg × {fmt(frac * 100)}% "
                                        f"(placeholder from '{a.label}')"))
            continue
        for j in journeys:
            r = routes[j.route_id]
            for i, leg in enumerate(r.outbound):
                if not leg.factor_id:
                    continue
                new: Optional[list[Leg]] = None
                if h["kind"] == "route_swap" and leg.mode in h["from_modes"]:
                    new = [l if k != i else Leg(mode=h["to_mode"], factor_id=h["to_factor_id"], km=l.km) for k, l in enumerate(r.outbound)]
                elif h["kind"] == "route_share" and leg.mode in h["modes"]:
                    new = [l if k != i else l.model_copy(update={"occupancy": l.occupancy + 1}) for k, l in enumerate(r.outbound)]
                elif h["kind"] == "route_drop_short" and leg.mode in h["modes"] and leg.km <= rules["short_leg_km"]:
                    new = [l if k != i else Leg(mode="walk", km=l.km) for k, l in enumerate(r.outbound)]
                if new is None:
                    continue
                saved = j.kg - _route_journey_kg(book, r.id, day, new, factors)
                if saved <= 0:
                    continue
                out.append(Suggestion(
                    habit_id=h["id"], target_key=f"{h['id']}:{r.id}:{i}",
                    label=h["label"].format(mode=leg.mode.replace("_", "-"), route=r.name), category="travel",
                    est_kg=saved, quality="sourced factors",
                    basis=f"{r.name} today: {fmt(round(j.kg, 3))} kg as planned, recomputed with the change "
                          f"(both directions, same legs reversed)"))
    best: dict[str, Suggestion] = {}
    for s in out:   # one suggestion per habit: the one with the biggest estimated saving
        if s.habit_id not in best or s.est_kg > best[s.habit_id].est_kg:
            best[s.habit_id] = s
    ranked = sorted(best.values(), key=lambda s: s.est_kg, reverse=True)
    for s in ranked:
        s.done_last_7 = recent_done.get(s.habit_id, 0)
    # Previous progress: habits already done on 5+ of the last 7 days are routine, so they move down the list.
    ranked.sort(key=lambda s: (s.done_last_7 >= 5, -s.est_kg))
    return ranked[:limit]


class DayTargets(BaseModel):
    day: date
    total: int
    completed: int


class Points(BaseModel):
    total: int
    today: int
    streak_days: int
    breakdown: list[str]       # human-readable rule applications, newest first (max 10)


def points(days: Iterable[DayTargets], today: date, rules: dict) -> Points:
    by_day = {d.day: d for d in days}
    total, today_pts, log = 0, 0, []
    streak = 0
    prev: Optional[date] = None
    for d in sorted(by_day):
        t = by_day[d]
        streak = (streak + 1 if prev == d - timedelta(days=1) else 1) if t.completed else 0
        if t.completed:
            prev = d
        pts = t.completed * rules["points_per_completed_target"]
        why = [f"{t.completed} × {rules['points_per_completed_target']}"] if t.completed else []
        if t.total >= rules["min_targets"] and t.completed == t.total:
            pts += rules["all_targets_bonus"]
            why.append(f"all done +{rules['all_targets_bonus']}")
        if streak > 1:
            bonus = rules["streak_bonus_per_day"] * min(streak - 1, rules["streak_bonus_max_days"])
            pts += bonus
            why.append(f"{streak}-day streak +{bonus}")
        total += pts
        if d == today:
            today_pts = pts
        if pts:
            log.append(f"{d.isoformat()}: {pts} ({', '.join(why)})")
    current_streak = streak if prev in (today, today - timedelta(days=1)) else 0
    return Points(total=total, today=today_pts, streak_days=current_streak, breakdown=list(reversed(log))[:10])


class Garden(BaseModel):
    stage: int
    name: str
    points: int
    next_at: Optional[int]
    progress: float            # 0..1 towards the next stage
    unlocked: list[str]


def garden(total_points: int, stages: list[dict]) -> Garden:
    idx = max(i for i, s in enumerate(stages) if total_points >= s["points"])
    nxt = stages[idx + 1]["points"] if idx + 1 < len(stages) else None
    lo = stages[idx]["points"]
    return Garden(stage=idx, name=stages[idx]["name"], points=total_points, next_at=nxt,
                  progress=1.0 if nxt is None else (total_points - lo) / (nxt - lo),
                  unlocked=[s["unlock"] for s in stages[: idx + 1]])
