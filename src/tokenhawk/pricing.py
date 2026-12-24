"""Lego 1 - price table and cost maths. No network: prices ship with the package
and can be overridden in <TOKENHAWK_HOME>/prices.json."""
from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from importlib import resources
from typing import Optional

from .paths import home, warn_once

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

    def __post_init__(self) -> None:         # a gateway can report odd counts; a call never earns money back
        for k in ("input_tokens", "cached_tokens", "cache_write_tokens", "output_tokens"):
            setattr(self, k, max(0, int(getattr(self, k) or 0)))

    @property
    def prompt_tokens(self) -> int:
        return self.input_tokens + self.cached_tokens + self.cache_write_tokens


def load_prices() -> dict:
    bundled = json.loads(resources.files("tokenhawk").joinpath("prices.json").read_text())
    models = dict(bundled["models"])
    override = home() / "prices.json"
    if override.exists():
        for name, price in _own_prices(override).items():
            why = _price_problem(price)
            if why:
                warn_once(f"price {name}", f"{override}: the price for {name!r} was skipped, because {why}")
            else:
                models[str(name).strip().lower()] = price
    return models


def _own_prices(path) -> dict:
    """Your prices.json. A mistake in it must not stop the counting, so it's reported once and left out."""
    try:
        models = json.loads(path.read_text(encoding="utf-8-sig")).get("models", {})
        if isinstance(models, dict):
            return models
        why = '"models" must be a set of names and prices'
    except json.JSONDecodeError as e:
        why = f"{e.msg.lower()} at line {e.lineno}"
    except (OSError, ValueError, AttributeError) as e:
        why = str(e)
    warn_once("prices", f"{path} can't be used, so the built-in prices are. What's wrong: {why}")
    return {}


def _price_problem(p) -> Optional[str]:
    def bad(v):
        return isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0
    if not isinstance(p, dict):
        return "it isn't a set of prices"
    for k in ("input", "output"):
        if k not in p:
            return f'it has no "{k}"'
    for k in ("input", "output", "cached_input", "cache_write", "long_threshold"):
        if k in p and bad(p[k]):
            return f'"{k}" must be a number of 0 or more'
    if "long" in p and (not isinstance(p["long"], dict) or any(bad(v) for v in p["long"].values())):
        return '"long" must be a set of prices'
    return None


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
