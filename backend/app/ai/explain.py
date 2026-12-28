"""'Why this action?' answered only from passages we have opened, with numbered citations.

Retrieval is simple keyword scoring over a dozen passages (no embeddings needed at this size).
The LLM only writes prose. A guard rejects any answer that cites a passage we did not give it
or states a number that is not in the passages or the engine's own result; then we fall back
to a plain template built from the same passages.
"""
import json
import math
import re
from functools import lru_cache
from pathlib import Path
from typing import Optional

from pydantic import BaseModel

from app.ai.config import ai_enabled
from app.ai.providers import AllProvidersFailed, generate

CORPUS = Path(__file__).with_name("corpus.json")
CACHE = Path(__file__).with_name("demo_cache.json")

# Which passage tags fit which action (keeps retrieval predictable for a demo).
ACTION_HINTS = {
    "ac_24": "electricity grid ac", "led_lights": "electricity grid led lights", "standby_off": "electricity grid standby",
    "cab_to_metro": "cab car hatchback metro ridership", "cab_to_bus": "cab car hatchback bus", "share_cabs": "cab share occupancy",
    "bike_to_bus": "two_wheeler bus", "cycle_short_trips": "two_wheeler cycle", "pressure_cooker": "lpg cooking",
    "compost": "waste compost landfill", "segregate_recycle": "waste recycle landfill",
}


class Citation(BaseModel):
    n: int
    id: str
    source: str
    url: str
    page: Optional[int]
    text: str


class Explanation(BaseModel):
    action_id: str
    text: str
    citations: list[Citation]
    source: str          # gemini / groq / openrouter / cached / template
    note: str = ""


@lru_cache(maxsize=1)
def passages() -> list[dict]:
    return json.loads(CORPUS.read_text(encoding="utf-8"))["passages"]


def _tokens(s: str) -> list[str]:
    return re.findall(r"[a-z0-9_]+", s.lower())


def retrieve(query: str, k: int = 3) -> list[dict]:
    ps = passages()
    docs = [_tokens(p["text"] + " " + " ".join(p["tags"]) * 2) for p in ps]
    n = len(docs)
    q = set(_tokens(query))
    scores = []
    for p, d in zip(ps, docs):
        s = sum(math.log(1 + n / (1 + sum(t in dd for dd in docs))) * d.count(t) for t in q)
        scores.append((s, p))
    return [p for s, p in sorted(scores, key=lambda x: -x[0]) if s > 0][:k]


_NUM = re.compile(r"\d[\d,]*(?:\.\d+)?")


def _numbers(s: str) -> set[str]:
    return {m.group().replace(",", "").rstrip(".") for m in _NUM.finditer(s)}


def guard(answer: str, context: str, n_passages: int) -> list[str]:
    """Problems with an LLM answer; empty list = safe to show."""
    problems = []
    allowed = _numbers(context) | {str(i) for i in range(1, n_passages + 1)}
    stray = sorted(x for x in _numbers(answer) - allowed if not re.fullmatch(r"20\d\d", x))
    if stray:
        problems.append(f"numbers not in the sources or engine result: {stray}")
    cited = {int(c) for c in re.findall(r"\[(\d+)\]", answer)}
    if not cited:
        problems.append("no citations")
    if any(c < 1 or c > n_passages for c in cited):
        problems.append("cites a passage that was not provided")
    return problems


def _engine_facts(action: dict) -> str:
    rupees = "not estimated (no sourced price)" if action.get("rupees_saved_year") is None else f"₹{round(action['rupees_saved_year'])} per year"
    return (f"Action: {action['label']}. Engine result (deterministic, already computed): "
            f"{round(action['co2_saved_kg_year'], 1)} kg CO2e saved per year; rupees: {rupees}; effort: {action['effort']}. "
            f"Formula: {action['formula']}")


def _template(action: dict, cites: list[Citation], note: str) -> Explanation:
    refs = " ".join(f"[{c.n}]" for c in cites)
    text = (f"{action['label']}: the app's engine calculates {round(action['co2_saved_kg_year'], 1)} kg CO2e saved per year "
            f"from your own inputs. The emission factors behind that number come from the sources listed {refs}.")
    return Explanation(action_id=action["id"], text=text, citations=cites, source="template", note=note)


def _cached(action_id: str) -> Optional[Explanation]:
    if not CACHE.exists():
        return None
    data = json.loads(CACHE.read_text(encoding="utf-8"))
    hit = data.get(action_id)
    return Explanation.model_validate({**hit, "source": "cached", "note": f"saved earlier from {hit['source']}"}) if hit else None


def explain(action: dict) -> Explanation:
    """`action` is one item from rank_actions (engine numbers included)."""
    found = retrieve(ACTION_HINTS.get(action["id"], action["label"]) + " " + action["label"])
    cites = [Citation(n=i + 1, id=p["id"], source=p["source"], url=p["url"], page=p["page"], text=p["text"]) for i, p in enumerate(found)]
    if not ai_enabled():
        return _cached(action["id"]) or _template(action, cites, "AI is switched off (AI_ENABLED is not set).")

    facts = _engine_facts(action)
    sources = "\n".join(f"[{c.n}] {c.source}: \"{c.text}\"" for c in cites)
    prompt = (
        "You explain to an Indian college student why a carbon-reduction action helps.\n"
        "Rules: use ONLY the numbered sources and the engine result below. Cite sources as [1], [2]. "
        "Do not calculate anything and do not state any number that is not written below. "
        "Two or three short sentences, plain words.\n\n"
        f"{facts}\n\nSources:\n{sources}\n"
    )
    try:
        answer, provider = generate(prompt)
    except AllProvidersFailed as e:
        return _cached(action["id"]) or _template(action, cites, f"AI unavailable ({e}).")
    problems = guard(answer, facts + "\n" + sources, len(cites))
    if problems:
        return _template(action, cites, f"{provider} answer rejected: {'; '.join(problems)}.")
    return Explanation(action_id=action["id"], text=answer.strip(), citations=cites, source=provider)
