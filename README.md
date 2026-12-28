# Carbon Aura

A carbon footprint tracker for Indian students, campuses and organisations that shows the formula and source behind every number.

![Personal dashboard](images/personal-dashboard.png)
*Personal dashboard with today's footprint, likely range and baseline. All data shown is sample data.*

## Problem and solution

Many carbon calculators ask for a lot of typing, return one unexplained number and never check whether a change worked.

Carbon Aura takes data from bills, regular routes and one-tap daily check-ins. A deterministic engine calculates emissions with mostly official Indian factors, and the next electricity bill is compared with the actions a user said they took.

## Key features

- **Personal:** daily, weekly and monthly footprint for travel, electricity, cooking gas and waste, with daily targets and a what-if simulator
- **Campus:** energy use predicted from rooms, equipment and schedules, then checked against real bills
- **Organisation:** scope 1, 2 and limited scope 3 totals across facilities, with targets and comparisons
- **Bill import:** PDF upload with OCR fallback, Gmail through n8n, or manual entry. Imported bills wait for the user to confirm them.
- **Bill cross-check:** compares claimed savings with the next bill, adjusted for weather when the home address is set
- **Access control:** campus and organisation accounts need a matching email domain and an access code, and the server enforces member and admin roles
- **Reports:** printable report, CSV export and a methodology page generated from the factor table

## Tech stack

| Part | Tools |
|---|---|
| Backend | Python, FastAPI, SQLModel, SQLite |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, Recharts |
| Bill reading | pypdfium2, Tesseract OCR |
| Optional services | n8n, Gemini, Groq or OpenRouter, LangGraph |
| Testing | pytest (135 tests), TypeScript type checking |

## Architecture

```text
React app ──▶ FastAPI routes ──▶ Calculation engine ◀── Emission factors (JSON)
                    │
                    ▼
              SQLite (inputs only)
```

```text
carbon-aura/
├── backend/
│   ├── app/engine/         # Pure calculation code: no files, network or database
│   ├── app/api/            # API routes
│   ├── app/ai/             # Optional AI features, off by default
│   ├── app/integrations/   # PDF bills, route distance, weather
│   ├── app/data/           # Emission factors and sample data
│   └── tests/
├── frontend/src/           # React pages and components
├── docs/                   # Architecture, deployment and data notes
└── images/                 # Screenshots
```

### Engineering decisions

- **One calculation engine:** the dashboards, reports and CSV export share the same functions, so their totals cannot drift apart.
- **Only inputs are stored:** results are recalculated on request, so correcting a factor updates every total.
- **Traceable factors:** each of the 63 factors has a source, year and quality label. 59 are official, 1 is derived and 3 are flagged as unverified.
- **AI never calculates emissions:** it can read bills, order suggestions and word messages. A check rejects AI text containing figures the engine did not supply, and every AI feature has a non-AI fallback.

More detail: [Architecture](docs/ARCHITECTURE.md) · [Unverified inputs](docs/UNVERIFIED.md) · [Database](docs/DATABASE.md)

## Screenshots

**What-if simulator**

![What-if simulator](images/what-if-simulator.png)

**Campus dashboard with carbon budget and modelled load by building**

![Campus dashboard](images/campus-dashboard.png)

**Predicted campus electricity compared with bills**

![Bill check and target planner](images/bill-check-planner.png)

**Organisation totals across facilities**

![Organisation dashboard](images/organisation-dashboard.png)

<details>
<summary>More screenshots</summary>

**EcoGarden, which grows as daily targets are completed**

![EcoGarden](images/eco-garden.png)

**Methodology page**

![Methodology page](images/methodology.png)

</details>

## Run it locally

You need Python 3.11+ and Node.js 20.19+. Commands are for macOS and Linux.

```bash
git clone https://github.com/anshikamanila/carbon-aura.git
cd carbon-aura

python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt

cd frontend && npm ci && npm run build && cd ..
cd backend && .venv/bin/python -m uvicorn app.main:app --port 8000
```

Open http://127.0.0.1:8000 and sign in with a [demo account](docs/DEMO_ACCOUNTS.md). Sample data is created on first start.

Scanned bills also need Tesseract (`brew install tesseract` on macOS). Optional settings are listed in [.env.example](.env.example).

Run the checks from the project root:

```bash
(cd backend && .venv/bin/python -m pytest -q)
(cd frontend && npm run typecheck)
```

There is no hosted demo yet. [Deployment steps](docs/DEPLOY.md) are included.

## Limitations and future improvements

- Campus and organisation data is fictional, and the building heatmap is modelled from schedules rather than metered.
- Appliance wattages, some savings percentages and the metro, waste and piped-gas factors still need better sources.
- The Gmail import has not been run end to end with a live inbox, and the gas bill reader needs testing on real bills.
- The utility portal import is a simulation.
- Next steps are a campus pilot, smart-meter data import and a hosted demo.

## Credits

Built by a team of two. Data sources and earlier work are listed in [Credits](docs/CREDITS.md).
