"""Bill scan as a small LangGraph: ingest → extract → validate → (ask_user | ready).

The graph has NO checkpointer and the image lives only in the in-memory state until `extract`
returns, which clears it. Nothing is written to disk. A person must always confirm the fields;
only `confirm_fields` (called after that) writes a measured record.
"""
import base64
import json
from datetime import date
from typing import Callable, Optional, TypedDict

from langgraph.graph import END, START, StateGraph

from app.ai.providers import generate

MAX_IMAGE_BYTES = 6 * 1024 * 1024
ALLOWED_MIME = {"image/jpeg", "image/png", "image/webp"}

# Plausibility checks. These ranges are UNVERIFIED PLACEHOLDERS (docs/UNVERIFIED.md), not sourced limits.
KWH_RANGE = (1, 5000)            # one household bill, kWh
DAYS_RANGE = (20, 70)            # billing period length (monthly or bi-monthly)
INR_PER_KWH_RANGE = (2, 20)      # implied average price, amount ÷ kWh
CONFIDENCE_MIN = 0.8

FIELDS = ("period_start", "period_end", "kwh", "amount_inr")

PROMPT = (
    "Read this Indian electricity bill. Return JSON only with keys: period_start (YYYY-MM-DD), period_end (YYYY-MM-DD), "
    "kwh (units consumed in this billing period, number), amount_inr (total amount payable for this period, number), "
    "and confidence: an object giving 0 to 1 for each of those four keys. Use null when a value is not printed. "
    "Copy numbers exactly as printed; do not calculate."
)

# Cached demo extraction: what the graph receives when you press "Try the demo bill" (no image, no AI call).
DEMO_EXTRACTION = {
    "period_start": "2026-09-14", "period_end": "2026-10-13", "kwh": 128, "amount_inr": 940,
    "confidence": {"period_start": 0.95, "period_end": 0.95, "kwh": 0.93, "amount_inr": 0.62},
}


class ScanState(TypedDict, total=False):
    image_b64: Optional[str]
    mime_type: str
    demo: bool
    fields: dict
    confidence: dict
    provider: str
    issues: list[str]
    questions: list[str]
    status: str               # needs_user / ready / failed
    error: str


def _num(x) -> Optional[float]:
    try:
        return float(str(x).replace(",", "")) if x is not None else None
    except ValueError:
        return None


def validate_fields(fields: dict) -> list[str]:
    issues = []
    kwh, amt = _num(fields.get("kwh")), _num(fields.get("amount_inr"))
    try:
        start, end = date.fromisoformat(str(fields.get("period_start"))), date.fromisoformat(str(fields.get("period_end")))
        days = (end - start).days
        if not DAYS_RANGE[0] <= days <= DAYS_RANGE[1]:
            issues.append(f"Billing period is {days} days; expected {DAYS_RANGE[0]}–{DAYS_RANGE[1]}.")
    except ValueError:
        issues.append("Billing period dates are missing or unreadable.")
    if kwh is None:
        issues.append("Units (kWh) are missing.")
    elif not KWH_RANGE[0] <= kwh <= KWH_RANGE[1]:
        issues.append(f"{kwh:g} kWh is outside the expected {KWH_RANGE[0]}–{KWH_RANGE[1]} kWh.")
    if kwh and amt is not None:
        rate = amt / kwh
        if not INR_PER_KWH_RANGE[0] <= rate <= INR_PER_KWH_RANGE[1]:
            issues.append(f"Amount ÷ units = ₹{rate:.2f}/kWh, outside the expected ₹{INR_PER_KWH_RANGE[0]}–{INR_PER_KWH_RANGE[1]}.")
    return issues


def build_graph(extractor: Optional[Callable[[str, str], dict]] = None):
    """`extractor(image_b64, mime) -> dict` defaults to the vision provider chain (tests pass a fake)."""

    def default_extractor(img: str, mime: str) -> dict:
        text, provider = generate(PROMPT, image=(img, mime), json_mode=True)
        data = json.loads(text.strip().removeprefix("```json").removesuffix("```"))
        data["_provider"] = provider
        return data

    extract_fn = extractor or default_extractor

    def ingest(s: ScanState) -> ScanState:
        if s.get("demo"):
            return {}
        if s.get("mime_type") not in ALLOWED_MIME:
            return {"status": "failed", "error": "Please upload a JPEG, PNG or WebP photo of the bill.", "image_b64": None}
        try:
            size = len(base64.b64decode(s.get("image_b64") or "", validate=True))
        except ValueError:
            return {"status": "failed", "error": "The image could not be read.", "image_b64": None}
        if size == 0 or size > MAX_IMAGE_BYTES:
            return {"status": "failed", "error": "The image is empty or larger than 6 MB.", "image_b64": None}
        return {}

    def extract(s: ScanState) -> ScanState:
        try:
            raw = dict(DEMO_EXTRACTION, _provider="cached demo") if s.get("demo") else extract_fn(s["image_b64"], s["mime_type"])
        except Exception as e:
            return {"status": "failed", "error": f"Could not read the bill ({type(e).__name__}). Enter it by hand instead.", "image_b64": None}
        conf = {k: float((raw.get("confidence") or {}).get(k) or 0) for k in FIELDS}
        # The image is dropped here: no later node, response or log ever sees it.
        return {"fields": {k: raw.get(k) for k in FIELDS}, "confidence": conf, "provider": raw.get("_provider", "?"), "image_b64": None}

    def validate(s: ScanState) -> ScanState:
        return {"issues": validate_fields(s["fields"])}

    def ask_user(s: ScanState) -> ScanState:
        qs = [f"Please check {k.replace('_', ' ')}: we read “{s['fields'].get(k)}” but are only {round(s['confidence'][k] * 100)}% sure."
              for k in FIELDS if s["confidence"][k] < CONFIDENCE_MIN]
        qs += [f"{i} Is this right?" for i in s["issues"]]
        return {"questions": qs, "status": "needs_user"}

    def ready(s: ScanState) -> ScanState:
        return {"questions": [], "status": "ready"}

    def after_validate(s: ScanState) -> str:
        low = any(v < CONFIDENCE_MIN for v in s["confidence"].values())
        return "ask_user" if low or s["issues"] else "ready"

    g = StateGraph(ScanState)
    for name, fn in [("ingest", ingest), ("extract", extract), ("validate", validate), ("ask_user", ask_user), ("ready", ready)]:
        g.add_node(name, fn)
    g.add_edge(START, "ingest")
    g.add_conditional_edges("ingest", lambda s: END if s.get("status") == "failed" else "extract")
    g.add_conditional_edges("extract", lambda s: END if s.get("status") == "failed" else "validate")
    g.add_conditional_edges("validate", after_validate)
    g.add_edge("ask_user", END)
    g.add_edge("ready", END)
    return g.compile()   # deliberately no checkpointer: state is not persisted anywhere


def scan(image_b64: Optional[str], mime_type: str = "", demo: bool = False, extractor=None) -> dict:
    out = build_graph(extractor).invoke({"image_b64": image_b64, "mime_type": mime_type, "demo": demo})
    out.pop("image_b64", None)
    out["always_confirm"] = "Nothing is saved until you confirm the fields."
    return out
