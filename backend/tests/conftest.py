import os
import tempfile

# Point the app at a throwaway database before anything imports app.db.
os.environ["CARBON_AURA_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")
# A developer's .env must not switch real AI calls on during tests (the loader never overrides a set variable).
os.environ["AI_ENABLED"] = "0"

import pytest
from sqlmodel import select


def _all_access_principal():
    """Legacy (pre-login) tests act as the demo student who is also admin of the sample campus and organisation."""
    from app.auth import MembershipOut, Principal
    from app.db import CampusDoc, OrgDoc, Profile, session
    with session() as s:
        p = s.exec(select(Profile).where(Profile.is_sample == True)).first()  # noqa: E712
        c = s.exec(select(CampusDoc).where(CampusDoc.is_sample == True)).first()  # noqa: E712
        o = s.exec(select(OrgDoc).where(OrgDoc.is_sample == True)).first()  # noqa: E712
    return Principal(user_id=0, email="student@personal-demo.test", name="test", profile_id=p.id, is_sample=True, memberships={
        "campus": MembershipOut(kind="campus", institution_id=1, institution_name="Sample", role="admin", doc_id=c.id, is_sample=True),
        "organization": MembershipOut(kind="organization", institution_id=2, institution_name="Sample", role="admin", doc_id=o.id, is_sample=True)})


@pytest.fixture(autouse=True)
def signed_in(request):
    """Every test runs signed in, except tests marked `real_auth` (they exercise the access rules themselves)."""
    from app.auth import current_user
    from app.main import app
    if request.node.get_closest_marker("real_auth"):
        yield
        return
    app.dependency_overrides[current_user] = _all_access_principal
    yield
    app.dependency_overrides.pop(current_user, None)
