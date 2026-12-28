# Architecture (plain words)

One Python web service does everything. It answers `/api/...` requests with JSON and serves the built React pages for every other URL. One service means one thing to start and one thing to deploy.

```
Browser (React pages)
   │  fetch /api/...
   ▼
FastAPI routers (backend/app/api)  ── read/write ──▶  SQLite (inputs only)
   │  call
   ▼
Engine (backend/app/engine)  ◀── reads ── data files (backend/app/data: factors.json, catalogs, samples)
```

## The engine is the only calculator
`backend/app/engine` is plain Python with no files, network or database. Give it inputs and the factor table; it returns numbers with their formulas. Because of that:
- Every figure on screen, in the report and in the CSV comes from the same functions.
- Tests can check the reference calculations exactly (`backend/tests/test_engine_vectors.py`).
- No AI model ever produces an emissions number.

| File | Job |
|---|---|
| `factors.py` | The factor schema; refuses a factor with no source, year or quality |
| `lookup.py` | Picks the right grid factor for a date (and says "latest published" when it falls back) |
| `emission.py` | One activity → one line: kg, formula, scope, labels, ± range |
| `uncertainty.py` | The illustrative bands and the root-sum-of-squares total |
| `personal.py` | A student's month → lines → totals, shares, biggest source |
| `trips.py` | Same journey by different modes |
| `scenario.py`, `actions.py` | Apply actions to a copy of the inputs and recompute; rank by CO2, ₹, effort, ₹/tonne |
| `history.py` | Before/after averages around the month an action started |
| `campus.py` | Rooms × loads × schedules → kWh and CO2e; the what-if simulator |
| `reconcile.py`, `planner.py` | Bill check (questions, not conclusions) and the greedy target planner |

## Data
- `factors.json`: every emission factor with source, year, quality and scope. The methodology page is generated from it.
- `actions.json`, `campus_actions.json`, `appliances.json`: placeholders (flagged unverified).
- `sample_personal.json`, `sample_campus.json`: the SAMPLE profile and campus.
- The database stores only inputs (months, markers, the campus inventory). Results are recomputed on every request, so fixing a factor fixes every number at once. On every start the app seeds the samples if they are missing, so a wiped disk is harmless.

## Frontend
React + Vite + TypeScript + Tailwind + Recharts. One page per route under `frontend/src/pages`, each loaded on demand. Calls are debounced so sliders feel instant while the engine stays the single source of truth.

## Accounts and access
- `app/auth.py`: sign-in, sessions (httpOnly cookie, token stored as a hash), institutions and memberships. FastAPI dependencies
  `current_user`, `campus_member`, `campus_admin`, `org_member`, `org_admin` sit in front of every data endpoint, so the browser
  never decides access. Personal data is per user (`User.profile_id`).
- `api/me.py` serves the personal dashboard, routes/journeys, inputs, daily targets and the what-if; `api/transport.py` serves
  bus routes and commuting for campus and organisation members. All numbers still come from the engine.
