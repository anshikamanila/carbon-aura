"""Thin REST clients for Gemini, Groq and OpenRouter, tried in order until one answers.

No SDKs: three small HTTPS calls are easier to read and test than three client libraries.
"""
from typing import Optional

import httpx

from app.ai.config import TEXT_CHAIN, TIMEOUT_S, VISION_CHAIN, Provider


class AllProvidersFailed(Exception):
    def __init__(self, errors: list[str]):
        super().__init__("; ".join(errors) or "no provider configured")
        self.errors = errors


def _post(url: str, headers: dict, body: dict) -> dict:
    """The only network call in the AI package (tests replace it)."""
    r = httpx.post(url, headers=headers, json=body, timeout=TIMEOUT_S)
    r.raise_for_status()
    return r.json()


def _gemini(p: Provider, prompt: str, image: Optional[tuple[str, str]], json_mode: bool) -> str:
    parts: list[dict] = [{"text": prompt}]
    if image:
        parts.append({"inline_data": {"mime_type": image[1], "data": image[0]}})
    body: dict = {"contents": [{"parts": parts}], "generationConfig": {"temperature": 0.1}}
    if json_mode:
        body["generationConfig"]["responseMimeType"] = "application/json"
    data = _post(f"https://generativelanguage.googleapis.com/v1beta/models/{p.model}:generateContent",
                 {"x-goog-api-key": p.key, "Content-Type": "application/json"}, body)
    return "".join(part.get("text", "") for part in data["candidates"][0]["content"]["parts"])


def _openai_style(url: str, p: Provider, prompt: str, image: Optional[tuple[str, str]], json_mode: bool) -> str:
    content: list[dict] | str = prompt
    if image:
        content = [{"type": "text", "text": prompt},
                   {"type": "image_url", "image_url": {"url": f"data:{image[1]};base64,{image[0]}"}}]
    body: dict = {"model": p.model, "temperature": 0.1, "messages": [{"role": "user", "content": content}]}
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    data = _post(url, {"Authorization": f"Bearer {p.key}", "Content-Type": "application/json"}, body)
    return data["choices"][0]["message"]["content"]


def _call(p: Provider, prompt: str, image: Optional[tuple[str, str]], json_mode: bool) -> str:
    if p.name == "gemini":
        return _gemini(p, prompt, image, json_mode)
    if p.name == "groq":
        return _openai_style("https://api.groq.com/openai/v1/chat/completions", p, prompt, image, json_mode)
    return _openai_style("https://openrouter.ai/api/v1/chat/completions", p, prompt, image, json_mode)


def generate(prompt: str, image: Optional[tuple[str, str]] = None, json_mode: bool = False) -> tuple[str, str]:
    """Returns (text, provider name). `image` is (base64 data, mime type). Raises AllProvidersFailed."""
    chain = VISION_CHAIN if image else TEXT_CHAIN
    errors = []
    for p in chain:
        if not p.configured:
            errors.append(f"{p.name}: no key")
            continue
        try:
            text = _call(p, prompt, image, json_mode)
            if text.strip():
                return text, p.name
            errors.append(f"{p.name}: empty answer")
        except Exception as e:  # network, quota, bad JSON shape: try the next provider
            errors.append(f"{p.name}: {type(e).__name__}")
    raise AllProvidersFailed(errors)
