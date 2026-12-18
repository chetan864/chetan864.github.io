"""Lego 4 - budgets: warn when spend passes a daily or monthly limit, or block further calls."""
from __future__ import annotations

import json
import warnings
from typing import Optional

from .paths import home
from . import store


class BudgetExceeded(RuntimeError):
    """Raised before a call when the budget action is 'block' and a limit is already passed."""


class BudgetWarning(UserWarning):
    pass


def _file():
    return home() / "config.json"


def get() -> dict:
    f = _file()
    return json.loads(f.read_text()) if f.exists() else {}


def set_budget(daily: Optional[float] = None, monthly: Optional[float] = None,
               action: Optional[str] = None) -> dict:
    cfg = get()
    if daily is not None:
        cfg["daily"] = daily
    if monthly is not None:
        cfg["monthly"] = monthly
    if action is not None:
        if action not in ("warn", "block"):
            raise ValueError("action must be 'warn' or 'block'")
        cfg["action"] = action
    _file().write_text(json.dumps(cfg, indent=2))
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
    """Keep recorded calls for this many days (None or 0: keep everything, the default)."""
    cfg = get()
    if days:
        if days < 1:
            raise ValueError("retention must be at least 1 day")
        cfg["retention_days"] = days
    else:
        cfg.pop("retention_days", None)
    _file().write_text(json.dumps(cfg, indent=2))
    return cfg
