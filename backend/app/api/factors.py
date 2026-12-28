from fastapi import APIRouter

from app.data.loader import load_factors

router = APIRouter(prefix="/api")


@router.get("/health")
def health() -> dict:
    return {"status": "ok"}


@router.get("/factors")
def list_factors() -> dict:
    factors = load_factors()
    return {"count": len(factors), "factors": [f.model_dump(by_alias=True) for f in factors]}
