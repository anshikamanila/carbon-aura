# Deploy

Carbon Aura is one Python service that also serves the built React app. Any host that can run a Python web service with Node available at build time will work. Steps below assume **Render** (free web service); adjust names for Railway/Fly.

## Before you start
- Push the repo to GitHub.
- No secrets are needed unless you turn on the optional AI features.

## Render
1. New → Web Service → connect the GitHub repo.
2. Runtime: Python 3. Root directory: leave empty (repo root).
3. Build command:
   ```
   pip install -r backend/requirements.txt && cd frontend && npm ci && npm run build
   ```
4. Start command:
   ```
   cd backend && python -m uvicorn app.main:app --host 0.0.0.0 --port $PORT
   ```
5. Environment: set `PYTHON_VERSION=3.12.7` (or any 3.11+ the host offers).
6. Deploy. Open `https://<service>.onrender.com/api/health` → `{"status":"ok"}`, then the root URL.

## Notes
- Accounts: set `COOKIE_SECURE=1` (the host serves HTTPS). For anything beyond a demo set `SEED_DEMO_USERS=0` and new `DEMO_*` codes, or the public demo accounts in docs/DEMO_ACCOUNTS.md will exist.
- Free hosts may wipe the disk. The app re-seeds SAMPLE data on every start, so this is safe.
- Free services sleep when idle; open the URL a minute before the demo.
- Render's Python runtime normally includes Node for the build step; if `npm` is not found, check the host's docs for adding Node, or use a Docker deploy.
