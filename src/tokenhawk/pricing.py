"""Lego 1 - price table and cost maths. No network: prices ship with the package
and can be overridden in <TOKENHAWK_HOME>/prices.json."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from importlib import resources
from typing import Optional

from .paths import home

# A dated or tagged variant of a priced model: gpt-4o-2024-08-06, claude-sonnet-4-5-20250929, x-latest
_SUFFIX = re.compile(r"^-(\d{8}|\d{4}-\d{2}-\d{2}|latest|preview|\d{2}-\d{4})$")
_PREFIXES = ("models/", "openai/", "anthropic/", "google/")


@dataclass
class Usage:
    provider: str
    model: str
    input_tokens: int = 0        # uncached input
    cached_tokens: int = 0       # cache reads
    cache_write_tokens: int = 0  # cache writes (Anthropic)
    output_tokens: int = 0       # includes reasoning/thinking tokens

    @property
    def prompt_tokens(self) -> int:
        return self.input_tokens + self.cached_tokens + self.cache_write_tokens


def load_prices() -> dict:
    bundled = json.loads(resources.files("tokenhawk").joinpath("prices.json").read_text())
    models = dict(bundled["models"])
    override = home() / "prices.json"
    if override.exists():
        models.update(json.loads(override.read_text()).get("models", {}))
    return models


def clean_model(model: str) -> str:
    m = (model or "").strip().lower()
    for p in _PREFIXES:
        if m.startswith(p):
            m = m[len(p):]
    return m


def find_price(model: str, prices: Optional[dict] = None) -> Optional[dict]:
    """Exact match, or a priced model plus a date/latest suffix. Anything else is
    reported as unpriced rather than guessed, so a new model never gets a wrong price."""
    prices = prices if prices is not None else load_prices()
    m = clean_model(model)
    if m in prices:
        return prices[m]
    for key in sorted(prices, key=len, reverse=True):
        if m.startswith(key) and _SUFFIX.match(m[len(key):]):
            return prices[key]
    return None


def cost_usd(u: Usage, prices: Optional[dict] = None) -> Optional[float]:
    p = find_price(u.model, prices)
    if p is None:
        return None
    if "long" in p and u.prompt_tokens > p.get("long_threshold", float("inf")):
        p = {**p, **p["long"]}
    inp = p["input"]
    total = (
        u.input_tokens * inp
        + u.cached_tokens * p.get("cached_input", inp)
        + u.cache_write_tokens * p.get("cache_write", inp)
        + u.output_tokens * p["output"]
    )
    return round(total / 1_000_000, 8)
