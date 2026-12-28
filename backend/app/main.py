"""FastAPI entry point. Serves the JSON API under /api and the built React app everywhere else."""
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse

from app.ai import api as ai_api
from app import auth
from app.api import campus, dashboards, demo, factors, home, ingest, inst_bills, me, org, personal, report, progress, tools, transport
from app.data.seed import seed_all
from app.db import init_db

DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


def load_dotenv() -> None:
    """Read KEY=value lines from .env (repo root, then backend/). Real environment variables win. Values are never logged."""
    for f in (Path(__file__).resolve().parents[2] / ".env", Path(__file__).resolve().parents[1] / ".env"):
        if f.is_file():
            for line in f.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    v = v.strip().strip('"').strip("'")
                    if v:
                        os.environ.setdefault(k.strip(), v)


load_dotenv()



@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    seed_all()   # idempotent: safe on every start
    yield


app = FastAPI(title="Carbon Aura", lifespan=lifespan)
app.include_router(auth.router)
app.include_router(factors.router)
app.include_router(home.router)   # before me: /api/me/targets/ai must not be shadowed
app.include_router(me.router)
app.include_router(tools.router)    # PDF bill reader + route distance
app.include_router(ingest.router)   # email bill import (n8n), review before it counts
app.include_router(transport.router)
app.include_router(personal.router)
app.include_router(progress.router)
app.include_router(campus.router)
app.include_router(report.router)
app.include_router(demo.router)
app.include_router(inst_bills.router)   # campus / organisation bill imports (admins confirm)
app.include_router(dashboards.router)   # before org/campus so /api/org/overview is not taken by a path parameter
app.include_router(org.router)
app.include_router(ai_api.router)   # LLM calls only when AI_ENABLED=1


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str):
    """Serve a built file if it exists, otherwise index.html so React Router can handle the URL."""
    if path.startswith("api/"):
        raise HTTPException(status_code=404)
    if not DIST.exists():
        raise HTTPException(status_code=503, detail="Frontend not built. Run: cd frontend && npm run build")
    candidate = (DIST / path).resolve()
    if path and candidate.is_file() and DIST in candidate.parents:
        return FileResponse(candidate)
    return FileResponse(DIST / "index.html")
