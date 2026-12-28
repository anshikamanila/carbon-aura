"""Settings. Everything AI is OFF unless AI_ENABLED=1 and at least one key is set.

Keys come from the environment only (see .env.example). They are never logged or returned by the API.
"""
import os
from dataclasses import dataclass


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


@dataclass(frozen=True)
class Provider:
    name: str
    key_env: str
    model_env: str
    default_model: str
    vision: bool

    @property
    def key(self) -> str:
        return _env(self.key_env)

    @property
    def model(self) -> str:
        return _env(self.model_env, self.default_model)

    @property
    def configured(self) -> bool:
        return bool(self.key)


# Order matters: Gemini Flash first (text + vision), Groq for text, OpenRouter as the last resort.
GEMINI = Provider("gemini", "GEMINI_API_KEY", "GEMINI_MODEL", "gemini-3.6-flash", vision=True)
GROQ = Provider("groq", "GROQ_API_KEY", "GROQ_MODEL", "openai/gpt-oss-120b", vision=False)
OPENROUTER = Provider("openrouter", "OPENROUTER_API_KEY", "OPENROUTER_MODEL", "openrouter/free", vision=True)
TEXT_CHAIN = (GEMINI, GROQ, OPENROUTER)
VISION_CHAIN = (GEMINI, OPENROUTER)


def ai_enabled() -> bool:
    return _env("AI_ENABLED") in {"1", "true", "yes"}


TIMEOUT_S = float(_env("AI_TIMEOUT_S", "25"))
