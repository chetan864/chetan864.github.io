"""Lego 4 - budgets: warn when spend passes a daily or monthly limit, or block further calls."""
from __future__ import annotations

import json
import math
import os
import warnings
from typing import Optional

from .paths import home, warn_once
from . import store


class BudgetExceeded(RuntimeError):
    """Raised before a call when the budget action is 'block' and a limit is already passed."""


class BudgetWarning(UserWarning):
    pass


def _file():
    return home() / "config.json"


def get(strict: bool = False) -> dict:
    """The settings. A damaged file must not make your AI calls fail: it's reported once and treated as empty.
    With strict (used before a change is saved) it raises instead, so your settings aren't overwritten."""
    f = _file()
    if not f.exists():
        return {}
    try:
        cfg = json.loads(f.read_text(encoding="utf-8-sig"))
        if not isinstance(cfg, dict):
            raise ValueError("it isn't a set of settings")
    except (OSError, ValueError) as e:
        msg = f"{f} can't be read ({e}). Correct it, or delete it and set your budget again"
        if strict:
            raise ValueError(msg) from None
        warn_once("config", msg + ". Until then no budget, loop guard or retention is applied")
        return {}
    for k in ("daily", "monthly"):
        if cfg.get(k) is not None:
            try:
                cfg[k] = amount(cfg[k], k)
            except ValueError as e:
                warn_once(f"config {k}", f"{f}: {e}. This limit is not applied")
                del cfg[k]
    return cfg


def amount(value, name: str) -> float:
    """A limit in dollars. NaN, infinity and negatives would switch the protection off without a word."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise ValueError(f"{name} must be a number of 0 or more")
    return value


def save(cfg: dict) -> None:
    """Write to the side and swap, so a full disk or a second writer can't leave half a file."""
    f = _file()
    tmp = f.with_name(f"{f.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    os.replace(tmp, f)


def set_budget(daily: Optional[float] = None, monthly: Optional[float] = None,
               action: Optional[str] = None) -> dict:
    cfg = get(strict=True)
    if daily is not None:
        cfg["daily"] = amount(daily, "daily")
    if monthly is not None:
        cfg["monthly"] = amount(monthly, "monthly")
    if action is not None:
        if action not in ("warn", "block"):
            raise ValueError("action must be 'warn' or 'block'")
        cfg["action"] = action
    save(cfg)
    return cfg


def status() -> list[tuple[str, float, float]]:
    """(period, spent, limit) for each limit that is set."""
    cfg = get()
    out = []
    for period, key in (("today", "daily"), ("month", "monthly")):
        if cfg.get(key) is not None:
            out.append((period, store.spent(store.period_start(period)), float(cfg[key])))
    return out


def over() -> list[tuple[str, float, float]]:
    return [s for s in status() if s[1] >= s[2]]


def check_before_call() -> None:
    if get().get("action") == "block":
        hit = over()
        if hit:
            period, spent, limit = hit[0]
            raise BudgetExceeded(f"tokenhawk: {period} spend ${spent:.4f} has reached the ${limit:.2f} limit")


def check_after_call() -> None:
    for period, spent, limit in over():
        warnings.warn(f"tokenhawk: {period} spend ${spent:.4f} is over the ${limit:.2f} limit", BudgetWarning,
                      stacklevel=3)


def set_retention(days: Optional[float]) -> dict:
    """Keep recorded calls for this many days (None: keep everything, the default)."""
    cfg = get(strict=True)
    if days is not None:
        if not isinstance(days, (int, float)) or not math.isfinite(days) or days < 1:
            raise ValueError("retention must be at least 1 day")
        cfg["retention_days"] = days
    else:
        cfg.pop("retention_days", None)
    save(cfg)
    return cfg
