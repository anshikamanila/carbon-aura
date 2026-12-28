# Where the data lives

Carbon Aura stores everything in **one SQLite file**: `backend/carbon_aura.db`.
- You can move it by setting `CARBON_AURA_DB=/full/path/file.db` in `.env`.
- It is git-ignored, so it never goes to GitHub.
- It is created and seeded with SAMPLE data the first time the server starts.
- Only inputs are stored. Every footprint figure is recomputed by the engine when a page asks for it.

## Open it

| Way | How |
|---|---|
| Terminal (built into macOS) | `sqlite3 -readonly backend/carbon_aura.db` then `.tables`, `.schema user`, `SELECT ...;`, `.quit` |
| App (free) | [DB Browser for SQLite](https://sqlitebrowser.org): File → Open Database (Read Only) → `backend/carbon_aura.db` |
| VS Code | the "SQLite Viewer" extension, then click the file |

Open it **read-only** while the server runs, so you don't lock or change it by accident.

Useful queries:
```sql
SELECT email, name, is_sample FROM user;
SELECT u.email, i.name, m.role FROM membership m JOIN user u ON u.id = m.user_id JOIN institution i ON i.id = m.institution_id;
SELECT period, inputs_json FROM monthlyrecord WHERE profile_id = 1 ORDER BY period;
SELECT kind, source, period_end, kwh, quantity, status FROM importedbill ORDER BY received_at DESC;
SELECT day, kind, item_id, value FROM checkin ORDER BY day DESC LIMIT 30;
SELECT period, points, reason FROM pointadjustment;
```

## Tables

| Table | What it holds |
|---|---|
| `user`, `authsession`, `institution`, `membership`, `institutionrequest` | Accounts and access. Passwords, session tokens and access codes are stored only as hashes. |
| `profile`, `monthlyrecord`, `actionmarker` | Each person's monthly inputs (electricity, trips, fuels, waste) and action start markers. |
| `routedoc`, `journeylog` | Common routes and the confirmed, corrected or not-taken journeys. |
| `homeprofile`, `checkin` | The home routine and each day's one-tap check-ins (cooking minutes, appliance hours, waste level). |
| `dailytarget`, `pointadjustment` | Daily targets and ticks, plus EcoPoints taken back after a bill check. |
| `importedbill`, `ingesttoken`, `pngreading` | Bills waiting for review (email, PDF, portal), the hashed n8n tokens, and PNG readings. |
| `campusdoc`, `orgdoc`, `transportdoc` | The campus and organisation inventories and their bus routes, each as one JSON document. |

## Back up, reset, share
- **Back up:** stop the server, then copy the file, e.g. `cp backend/carbon_aura.db ~/carbon-aura-backup.db`.
- **Reset sample data only:** use "Reset" in Settings while signed in as the demo users (campus and organisation resets need their admins).
- **Start completely fresh:** stop the server and delete the file. It is recreated with only the sample data, and **real accounts are lost**.
- **Share the code:** the file holds real accounts once people sign up, so never commit or send it.
- **Different database:** the Postgres container on this Mac (`college-os-db`) belongs to another project; Carbon Aura does not use it.
