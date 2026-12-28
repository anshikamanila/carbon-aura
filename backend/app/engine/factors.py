"""The Factor schema and pure validation.

No file I/O here: the engine only receives already-loaded data.
"""
from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

Quality = Literal["official", "derived", "unverified"]


class ValidFor(BaseModel):
    """Date window a factor applies to, e.g. one Indian financial year (Apr 1 to Mar 31)."""

    from_: date = Field(alias="from")
    to: date

    model_config = {"populate_by_name": True}


class Factor(BaseModel):
    id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    category: str = Field(min_length=1)
    scope: Literal[1, 2, 3]
    value: float = Field(ge=0)
    unit: str = Field(min_length=1)
    quality: Quality
    source_name: str = Field(min_length=1)
    source_url: str
    source_year: int = Field(ge=1990, le=2100)
    valid_for: Optional[ValidFor] = None
    notes: str

    @model_validator(mode="after")
    def _official_needs_link(self) -> "Factor":
        # An official or derived number must point at something a reader can open.
        # Unverified placeholders may lack a link, but must still say where they came from.
        if self.quality != "unverified" and not self.source_url.startswith("http"):
            raise ValueError(f"factor {self.id!r} is {self.quality} but has no source_url")
        return self


def parse_factors(raw: dict) -> list[Factor]:
    """Validate the factors.json payload. Raises pydantic.ValidationError or ValueError."""
    factors = [Factor.model_validate(item) for item in raw["factors"]]
    ids = [f.id for f in factors]
    dupes = {i for i in ids if ids.count(i) > 1}
    if dupes:
        raise ValueError(f"duplicate factor ids: {sorted(dupes)}")
    return factors
