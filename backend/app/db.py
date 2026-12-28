"""SQLite storage. Stores inputs only; every result is recomputed by the engine on request."""
import os
from pathlib import Path
from typing import Optional

from sqlmodel import Field, Session, SQLModel, create_engine

DEFAULT_DB = Path(__file__).resolve().parents[1] / "carbon_aura.db"


class Profile(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    is_sample: bool = False


class MonthlyRecord(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True)
    period: str                    # YYYY-MM
    inputs_json: str               # PersonalInputs as JSON
    is_sample: bool = False


class ActionMarker(SQLModel, table=True):
    """When the user started an action; drawn as a marker on the history chart."""
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True)
    action_id: str
    period: str                    # YYYY-MM the action started
    is_sample: bool = False


class CampusDoc(SQLModel, table=True):
    """The campus inventory (rooms, loads, schedules, fuel logs) stored as one validated JSON document."""
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    campus_json: str
    is_sample: bool = False


class OrgDoc(SQLModel, table=True):
    """The organisation (facilities, monthly activity, target) stored as one validated JSON document."""
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    org_json: str
    is_sample: bool = False


_engine = None


def get_engine():
    global _engine
    if _engine is None:
        url = "sqlite:///" + (os.environ.get("CARBON_AURA_DB") or str(DEFAULT_DB))
        _engine = create_engine(url, connect_args={"check_same_thread": False})
    return _engine


# Columns added after a table first shipped. create_all() never alters an existing table, so add them here
# (additive only; existing rows keep their data and get the default).
ADDED_COLUMNS = {"importedbill": [("kind", "VARCHAR NOT NULL DEFAULT 'electricity'"), ("quantity", "FLOAT")],
                 "user": [("ai_off", "BOOLEAN NOT NULL DEFAULT 0")]}


def init_db() -> None:
    eng = get_engine()
    SQLModel.metadata.create_all(eng)
    with eng.begin() as con:
        for table, cols in ADDED_COLUMNS.items():
            have = {r[1] for r in con.exec_driver_sql(f"PRAGMA table_info({table})")}
            for name, ddl in cols:
                if name not in have:
                    con.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")


def session() -> Session:
    return Session(get_engine())


# --- Accounts and institutions ---

class User(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    email: str = Field(index=True, unique=True)
    name: str
    password_hash: str              # pbkdf2_sha256$iterations$salt$hash
    profile_id: int = Field(foreign_key="profile.id")   # the user's own personal-mode data
    is_sample: bool = False
    ai_off: bool = False            # this person opted out of AI features


class Institution(SQLModel, table=True):
    """A registered campus or organisation. Its data is only served to verified members."""
    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str                       # campus / organization
    name: str
    email_domains: str              # comma-separated, e.g. "demo-campus.test"
    member_code_hash: str
    admin_code_hash: str
    doc_id: int                     # CampusDoc.id or OrgDoc.id
    is_sample: bool = False


class Membership(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    institution_id: int = Field(foreign_key="institution.id")
    role: str                       # member / admin


class AuthSession(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    token_hash: str = Field(index=True, unique=True)   # sha256 of the cookie value; the raw token is never stored
    user_id: int = Field(foreign_key="user.id")
    expires_at: float


class InstitutionRequest(SQLModel, table=True):
    """'My institution is not listed': a registration request for the team to review. Nothing is granted automatically."""
    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str
    institution_name: str
    contact_email: str
    message: str = ""
    created_at: float


# --- Personal-mode additions (routes, journeys, daily targets, PNG) ---

class RouteDoc(SQLModel, table=True):
    """A profile's recurring journeys (engine/routes.py Route list) as one JSON document."""
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True, unique=True)
    routes_json: str
    is_sample: bool = False


class JourneyLog(SQLModel, table=True):
    """What actually happened for one route on one day: confirmed, corrected, or not taken."""
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True)
    day: str                        # YYYY-MM-DD
    route_id: str
    status: str                     # confirmed / corrected / not_taken
    legs_json: str = ""             # corrected legs, if any
    is_sample: bool = False


class DailyTarget(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True)
    day: str                        # YYYY-MM-DD
    target_key: str                 # habit id (+ route and leg for route habits)
    habit_id: str
    label: str
    category: str
    est_kg: float = 0.0             # estimate shown when chosen; never added to the footprint
    completed: bool = False
    is_sample: bool = False


class PngReading(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True)
    period: str                     # YYYY-MM
    scm: float
    provenance: str = "measured"
    is_sample: bool = False


class TransportDoc(SQLModel, table=True):
    """Bus / shuttle routes and aggregated commuting for one campus or organisation (engine/transport.py Transport)."""
    id: Optional[int] = Field(default=None, primary_key=True)
    owner_kind: str                 # campus / organization
    doc_id: int                     # CampusDoc.id or OrgDoc.id
    transport_json: str
    is_sample: bool = False


# --- Email bill import via n8n (integration tokens + a review queue) ---

class IngestToken(SQLModel, table=True):
    """A per-user token for an automation (n8n). Only its SHA-256 is stored; the raw token is shown once."""
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    token_hash: str = Field(index=True, unique=True)
    created_at: float
    last_used_at: Optional[float] = None


class ImportedBill(SQLModel, table=True):
    """An electricity bill extracted outside the app (n8n + Gemini). Waits for the user's review; only a
    confirmed bill becomes a measured electricity record."""
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True)
    source: str                       # e.g. "n8n-gmail"
    source_ref: str = ""              # e.g. the Gmail message id (duplicate check)
    provider: str = ""
    period_start: str = ""            # YYYY-MM-DD as extracted (may be empty)
    period_end: str = ""
    kwh: Optional[float] = None
    amount_inr: Optional[float] = None
    issues_json: str = "[]"
    kind: str = "electricity"         # electricity / lpg / png
    quantity: Optional[float] = None  # gas only: kg of LPG or SCM of PNG
    status: str = "pending"           # pending / confirmed / rejected
    received_at: float
    decided_at: Optional[float] = None


# --- Daily check-ins, monthly goal and bill cross-checks ---

class HomeProfile(SQLModel, table=True):
    """The household routine behind daily check-ins (engine/checkins.py Home) as one JSON document."""
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True, unique=True)
    home_json: str


class CheckIn(SQLModel, table=True):
    """One confirmed value for one day: cooking minutes for a meal, hours for an appliance, or the waste level."""
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True)
    day: str
    kind: str                       # cooking / appliance / waste
    item_id: str
    value: float
    is_sample: bool = False


class PointAdjustment(SQLModel, table=True):
    """A cut (or restore) of EcoPoints after a bill showed the ticked targets did not add up."""
    id: Optional[int] = Field(default=None, primary_key=True)
    profile_id: int = Field(foreign_key="profile.id", index=True)
    period: str                     # YYYY-MM
    category: str
    points: int                     # negative = cut
    reason: str
    detail_json: str = "{}"
    seen: bool = False
    created_at: float


class InstitutionBill(SQLModel, table=True):
    """An electricity bill for a campus or an organisation facility, from email (n8n) or a PDF, waiting for an
    administrator to confirm it. Confirmed bills are written into the campus / organisation document."""
    id: Optional[int] = Field(default=None, primary_key=True)
    owner_kind: str                   # campus / organization
    doc_id: int
    facility_id: str = ""             # organisation facility (empty for a campus)
    source: str                       # n8n-gmail / pdf-upload
    source_ref: str = ""
    provider: str = ""
    period_start: str = ""
    period_end: str = ""
    kwh: Optional[float] = None
    amount_inr: Optional[float] = None
    issues_json: str = "[]"
    status: str = "pending"
    received_at: float
    decided_at: Optional[float] = None


class WeatherMonth(SQLModel, table=True):
    """Cached monthly cooling demand for a ~10 km grid cell (Open-Meteo archive), so a bill check needs no repeat calls."""
    id: Optional[int] = Field(default=None, primary_key=True)
    cell: str = Field(index=True)        # "12.9,77.6" (lat/lon rounded to 0.1°)
    period: str                          # YYYY-MM
    mean_c: float
    cdd: float                           # cooling degree-days above the base temperature
    days: int
