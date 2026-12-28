"""Accounts, institutions and server-side access control.

- Passwords: PBKDF2-SHA256 (stdlib), per-user salt. Raw passwords and session tokens are never stored.
- Sessions: a random token in an httpOnly cookie; the database keeps only its SHA-256.
- Campus / organization access needs ALL of: an account, an email on one of the institution's domains,
  and the institution's access code (the member code gives 'member', the admin code gives 'admin').
  The domain alone is never enough. Every campus/org endpoint checks membership on the server.
"""
import hashlib
import hmac
import os
import secrets
import time
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlmodel import select

from app.db import AuthSession, Institution, InstitutionRequest, Membership, Profile, User, session

COOKIE = "cl_session"
SESSION_SECONDS = 7 * 24 * 3600
PBKDF2_ITERATIONS = 200_000
Kind = Literal["campus", "organization"]


# ---------- hashing ----------

def hash_secret(secret: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    salt = secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", secret.encode(), salt.encode(), iterations).hex()
    return f"pbkdf2_sha256${iterations}${salt}${h}"


def check_secret(secret: str, stored: str) -> bool:
    try:
        _, it, salt, h = stored.split("$")
    except ValueError:
        return False
    got = hashlib.pbkdf2_hmac("sha256", secret.encode(), salt.encode(), int(it)).hex()
    return hmac.compare_digest(got, h)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------- the signed-in person ----------

class MembershipOut(BaseModel):
    kind: Kind
    institution_id: int
    institution_name: str
    role: Literal["member", "admin"]
    doc_id: int
    is_sample: bool


class Principal(BaseModel):
    user_id: int
    email: str
    name: str
    profile_id: int
    is_sample: bool
    memberships: dict[str, MembershipOut] = {}    # keyed by kind


def _principal(s, user: User) -> Principal:
    ms = {}
    for m in s.exec(select(Membership).where(Membership.user_id == user.id)).all():
        inst = s.get(Institution, m.institution_id)
        ms[inst.kind] = MembershipOut(kind=inst.kind, institution_id=inst.id, institution_name=inst.name,
                                      role=m.role, doc_id=inst.doc_id, is_sample=inst.is_sample)
    return Principal(user_id=user.id, email=user.email, name=user.name, profile_id=user.profile_id,
                     is_sample=user.is_sample, memberships=ms)


def current_user(request: Request) -> Principal:
    token = request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(status_code=401, detail="Please sign in.")
    with session() as s:
        sess = s.exec(select(AuthSession).where(AuthSession.token_hash == _token_hash(token))).first()
        if sess is None or sess.expires_at < time.time():
            raise HTTPException(status_code=401, detail="Your session has ended. Please sign in again.")
        user = s.get(User, sess.user_id)
        return _principal(s, user)


def _require(kind: Kind, admin: bool):
    label = "campus" if kind == "campus" else "organisation"

    def dep(p: Principal = Depends(current_user)) -> MembershipOut:
        m = p.memberships.get(kind)
        if m is None:
            raise HTTPException(status_code=403, detail=f"You are not a verified member of a {label}. Join one with its access code first.")
        if admin and m.role != "admin":
            raise HTTPException(status_code=403, detail=f"Only {label} administrators can change this.")
        return m
    return dep


campus_member = _require("campus", admin=False)
campus_admin = _require("campus", admin=True)
org_member = _require("organization", admin=False)
org_admin = _require("organization", admin=True)


# ---------- rules ----------

def email_domain(email: str) -> str:
    return email.rsplit("@", 1)[-1].strip().lower()


def domains(inst: Institution) -> list[str]:
    return [d.strip().lower() for d in inst.email_domains.split(",") if d.strip()]


def verify_join(inst: Institution, email: str, code: str) -> Literal["member", "admin"]:
    """Both checks, every time: the email domain AND the access code. Raises 403 with a plain reason."""
    if email_domain(email) not in domains(inst):
        raise HTTPException(status_code=403, detail=f"{inst.name} only accepts emails ending in "
                                                    f"{' or '.join('@' + d for d in domains(inst))}.")
    if check_secret(code.strip(), inst.admin_code_hash):
        return "admin"
    if check_secret(code.strip(), inst.member_code_hash):
        return "member"
    raise HTTPException(status_code=403, detail="That access code is not valid for this institution. Ask your administrator for the current code.")


# Small in-memory brake on password guessing (per email, per process).
_FAILS: dict[str, list[float]] = {}
MAX_FAILS, FAIL_WINDOW = 5, 300


def _throttle(key: str) -> None:
    now = time.time()
    recent = [t for t in _FAILS.get(key, []) if now - t < FAIL_WINDOW]
    _FAILS[key] = recent
    if len(recent) >= MAX_FAILS:
        raise HTTPException(status_code=429, detail="Too many attempts. Wait a few minutes and try again.")


def _fail(key: str) -> None:
    _FAILS.setdefault(key, []).append(time.time())


# ---------- endpoints ----------

router = APIRouter(prefix="/api")


class InstitutionOut(BaseModel):
    id: int
    kind: Kind
    name: str
    email_domains: list[str]
    is_sample: bool


@router.get("/institutions", response_model=list[InstitutionOut])
def list_institutions(kind: Kind) -> list[InstitutionOut]:
    """Names and accepted email domains only. No institution data is served before verification."""
    with session() as s:
        rows = s.exec(select(Institution).where(Institution.kind == kind).order_by(Institution.name)).all()
        return [InstitutionOut(id=i.id, kind=i.kind, name=i.name, email_domains=domains(i), is_sample=i.is_sample) for i in rows]


class RequestIn(BaseModel):
    kind: Kind
    institution_name: str = Field(min_length=2, max_length=120)
    contact_email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=200)
    message: str = Field(default="", max_length=1000)


@router.post("/institutions/requests")
def request_institution(body: RequestIn) -> dict:
    with session() as s:
        s.add(InstitutionRequest(**body.model_dump(), created_at=time.time()))
        s.commit()
    return {"received": True, "next": "The Carbon Aura team reviews requests and sets up the institution with its "
                                      "email domain and access codes. Nothing is visible until that is done."}


class AuthIn(BaseModel):
    mode: Literal["personal", "campus", "organization"]
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=200)
    password: str = Field(min_length=8, max_length=200)
    name: str = Field(default="", max_length=80)
    institution_id: Optional[int] = None
    access_code: str = Field(default="", max_length=100)


def _start_session(s, response: Response, user: User) -> None:
    token = secrets.token_urlsafe(32)
    s.add(AuthSession(token_hash=_token_hash(token), user_id=user.id, expires_at=time.time() + SESSION_SECONDS))
    s.commit()
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, samesite="lax", path="/",
                        secure=os.environ.get("COOKIE_SECURE") == "1")   # set COOKIE_SECURE=1 when served over HTTPS


def _join(s, user: User, body: AuthIn) -> None:
    """For campus/organization mode: make sure the user is a verified member, joining with the code if needed."""
    if body.mode == "personal":
        return
    if body.institution_id is None:
        raise HTTPException(status_code=422, detail="Choose your institution.")
    inst = s.get(Institution, body.institution_id)
    if inst is None or inst.kind != body.mode:
        raise HTTPException(status_code=404, detail="That institution is not registered. Use 'My institution isn't listed' to request it.")
    existing = s.exec(select(Membership).where(Membership.user_id == user.id)).all()
    same = next((m for m in existing if m.institution_id == inst.id), None)
    if same and not body.access_code:
        return
    if not body.access_code:
        raise HTTPException(status_code=403, detail=f"Enter the access code for {inst.name}.")
    role = verify_join(inst, user.email, body.access_code)
    other = next((m for m in existing if s.get(Institution, m.institution_id).kind == inst.kind and m.institution_id != inst.id), None)
    if other:
        raise HTTPException(status_code=409, detail="This account already belongs to another institution of this kind.")
    if same:
        same.role = role
        s.add(same)
    else:
        s.add(Membership(user_id=user.id, institution_id=inst.id, role=role))
    s.commit()


@router.post("/auth/register", response_model=Principal)
def register(body: AuthIn, response: Response) -> Principal:
    email = body.email.strip().lower()
    with session() as s:
        if s.exec(select(User).where(User.email == email)).first():
            raise HTTPException(status_code=409, detail="An account with this email already exists. Sign in instead.")
        if body.mode != "personal":
            inst = s.get(Institution, body.institution_id) if body.institution_id else None
            if inst is None or inst.kind != body.mode:
                raise HTTPException(status_code=404, detail="That institution is not registered. Use 'My institution isn't listed' to request it.")
            verify_join(inst, email, body.access_code)   # check before creating anything
        p = Profile(name=body.name or email.split("@")[0], is_sample=False)
        s.add(p)
        s.commit()
        s.refresh(p)
        user = User(email=email, name=body.name or email.split("@")[0], password_hash=hash_secret(body.password), profile_id=p.id)
        s.add(user)
        s.commit()
        s.refresh(user)
        _join(s, user, body)
        _start_session(s, response, user)
        return _principal(s, user)


@router.post("/auth/login", response_model=Principal)
def login(body: AuthIn, response: Response) -> Principal:
    email = body.email.strip().lower()
    _throttle(email)
    with session() as s:
        user = s.exec(select(User).where(User.email == email)).first()
        if user is None or not check_secret(body.password, user.password_hash):
            _fail(email)
            raise HTTPException(status_code=401, detail="Email or password is wrong.")
        _join(s, user, body)
        p = _principal(s, user)
        if body.mode != "personal" and body.mode not in p.memberships:
            raise HTTPException(status_code=403, detail="You are not a member of this institution yet.")
        _start_session(s, response, user)
        return p


class JoinIn(BaseModel):
    kind: Kind
    institution_id: int
    access_code: str = Field(min_length=1, max_length=100)


@router.post("/auth/join", response_model=Principal)
def join(body: JoinIn, p: Principal = Depends(current_user)) -> Principal:
    with session() as s:
        user = s.get(User, p.user_id)
        _throttle(f"join:{user.email}")
        try:
            _join(s, user, AuthIn(mode=body.kind, email=user.email, password="x" * 8, institution_id=body.institution_id,
                                  access_code=body.access_code))
        except HTTPException as e:
            if e.status_code == 403:
                _fail(f"join:{user.email}")
            raise
        return _principal(s, user)


@router.get("/auth/me", response_model=Principal)
def me(p: Principal = Depends(current_user)) -> Principal:
    return p


@router.post("/auth/logout")
def logout(request: Request, response: Response) -> dict:
    token = request.cookies.get(COOKIE)
    if token:
        with session() as s:
            for row in s.exec(select(AuthSession).where(AuthSession.token_hash == _token_hash(token))):
                s.delete(row)
            s.commit()
    response.delete_cookie(COOKIE, path="/")
    return {"signed_out": True}
