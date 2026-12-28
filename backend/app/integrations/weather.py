"""Monthly cooling demand at the user's home, from the free Open-Meteo historical weather archive (no key).

cooling degree-days (CDD) = Σ over the days of max(0, daily mean temperature − BASE_C)
Only the rounded location (0.1°, about 10 km) is sent and cached. Used to weather-adjust the electricity bill check:
hotter months raise fan and AC use, so a higher bill in May is not evidence that ticked targets were faked.
"""
import calendar
from collections import defaultdict
from datetime import date, timedelta
from typing import Optional

import httpx
from sqlmodel import select

from app.db import WeatherMonth, session

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
BASE_C = 22.0       # placeholder comfort base for Indian homes (fans/AC); listed in docs/UNVERIFIED.md
TIMEOUT = 8.0


def cell(lat: float, lon: float) -> str:
    return f"{round(lat, 1)},{round(lon, 1)}"


def fetch(lat: float, lon: float, start: date, end: date) -> dict[str, tuple[float, float, int]]:
    """{YYYY-MM: (mean °C, CDD, days)} from the archive. Raises httpx errors to the caller."""
    r = httpx.get(ARCHIVE, timeout=TIMEOUT, params={"latitude": round(lat, 1), "longitude": round(lon, 1), "start_date": start.isoformat(),
                                                    "end_date": end.isoformat(), "daily": "temperature_2m_mean", "timezone": "Asia/Kolkata"})
    r.raise_for_status()
    d = r.json()["daily"]
    acc: dict[str, list[float]] = defaultdict(list)
    for day, t in zip(d["time"], d["temperature_2m_mean"]):
        if t is not None:
            acc[day[:7]].append(float(t))
    return {p: (sum(v) / len(v), sum(max(0.0, x - BASE_C) for x in v), len(v)) for p, v in acc.items()}


def monthly_cdd(lat: float, lon: float, periods: list[str]) -> dict[str, float]:
    """CDD for each requested month (cached). Months the archive can't cover yet are left out. Never raises."""
    c = cell(lat, lon)
    with session() as s:   # plain tuples, not ORM rows, so nothing is read after the session closes
        have = {w.period: (w.cdd, w.days) for w in s.exec(select(WeatherMonth).where(WeatherMonth.cell == c)).all()}
    missing = [p for p in periods if p not in have or have[p][1] < calendar.monthrange(int(p[:4]), int(p[5:]))[1]]
    if missing:
        start = date(int(min(missing)[:4]), int(min(missing)[5:]), 1)
        last = max(missing)
        end = min(date(int(last[:4]), int(last[5:]), calendar.monthrange(int(last[:4]), int(last[5:]))[1]), date.today() - timedelta(days=6))
        if end >= start:
            try:
                got = fetch(lat, lon, start, end)
            except (httpx.HTTPError, KeyError, ValueError):
                got = {}
            with session() as s:
                for p, (mean, cdd, n) in got.items():
                    row = s.exec(select(WeatherMonth).where(WeatherMonth.cell == c, WeatherMonth.period == p)).first() or WeatherMonth(cell=c, period=p, mean_c=0, cdd=0, days=0)
                    row.mean_c, row.cdd, row.days = mean, cdd, n
                    s.add(row)
                    have[p] = (cdd, n)
                s.commit()
    return {p: have[p][0] * calendar.monthrange(int(p[:4]), int(p[5:]))[1] / have[p][1]
            for p in periods if p in have and have[p][1] >= 20}   # scale a nearly complete month to the full month


def sensitivity(points: list[tuple[float, float]]) -> Optional[float]:
    """kWh per cooling degree-day from the user's own bills: least-squares slope of kWh on CDD (needs 4+ months
    with some spread). None if the data can't support it; never negative."""
    if len(points) < 4:
        return None
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx < 25:
        return None
    return max(0.0, sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx)
