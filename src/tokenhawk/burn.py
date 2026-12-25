"""Burn-rate alerts: warn early when spend is on course to blow the budget, the way Google SRE
alerts on error budgets (SRE Workbook, "Alerting on SLOs": multiwindow, multi-burn-rate).

A burn rate of 1 means spending exactly at the pace that uses the whole budget by the end of
the period. 14.4 means 2% of a month's budget went in one hour. Each rule needs a long window
(is this real?) and a short window (is it still happening?), so a short spike that already
stopped doesn't page you, and a real runaway pages you within minutes.

It only reports. It never blocks a call; blocking stays with `tokenhawk budget --action block`.
Local only: it reads the same usage.db on this machine."""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Optional

from . import budget, store

DAY = 86400.0
MONTH = 30 * DAY

# (severity, burn rate, long window, short window) from the SRE Workbook's recommended starting point.
RULES = [
    ("page", 14.4, 3600.0, 300.0),
    ("page", 6.0, 6 * 3600.0, 1800.0),
    ("ticket", 1.0, 3 * DAY, 6 * 3600.0),
]


@dataclass
class Alert:
    severity: str
    burn_rate: float          # the lower of the two windows' rates (both must be over)
    threshold: float
    long_window_s: float
    short_window_s: float
    spent_long: float
    budget_used_pct: float    # share of the whole budget spent in the long window
    top: list = field(default_factory=list)   # (who, cost) biggest spenders in the long window

    def line(self) -> str:
        who = ", ".join(f"{k} ${v:.2f}" for k, v in self.top) or "-"
        return (f"[{self.severity.upper()}] burning {self.burn_rate:.1f}x the budget pace "
                f"(alert at {self.threshold:g}x) over the last {_dur(self.long_window_s)}: "
                f"${self.spent_long:.4f}, {self.budget_used_pct:.1f}% of the budget. Biggest: {who}")


def _dur(s: float) -> str:
    return f"{s / DAY:g} days" if s >= DAY else f"{s / 3600:g} h" if s >= 3600 else f"{s / 60:g} min"


def basis(cfg: Optional[dict] = None) -> Optional[tuple[str, float, float]]:
    """(name, limit, period seconds) the burn rate is measured against: the monthly limit if set,
    else the daily one. None when no limit is set."""
    cfg = budget.get() if cfg is None else cfg
    if cfg.get("monthly"):
        return "monthly", float(cfg["monthly"]), MONTH
    if cfg.get("daily"):
        return "daily", float(cfg["daily"]), DAY
    return None


def rate(spent: float, window_s: float, limit: float, period_s: float) -> float:
    """How many times faster than the even pace the budget is being spent."""
    allowed = limit * window_s / period_s
    return float("inf") if allowed <= 0 and spent > 0 else (spent / allowed if allowed > 0 else 0.0)


def _top(since: float, by: str, n: int = 3) -> list:
    return [(row[0], round(float(row[4]), 4)) for row in store.summary(since, by=by)[:n] if row[4]]


def check(now: Optional[float] = None, by: str = "tag") -> list[Alert]:
    """Every rule that fires now. Empty when spend is on pace or no budget is set."""
    b = basis()
    if b is None:
        return []
    _, limit, period = b
    now = time.time() if now is None else now
    out = []
    for severity, threshold, long_w, short_w in RULES:
        spent_long = store.spent(now - long_w)
        spent_short = store.spent(now - short_w)
        r_long = rate(spent_long, long_w, limit, period)
        r_short = rate(spent_short, short_w, limit, period)
        if r_long >= threshold and r_short >= threshold:
            used = 100.0 * spent_long / limit if limit > 0 else 100.0
            out.append(Alert(severity, min(r_long, r_short), threshold, long_w, short_w,
                             round(spent_long, 6), round(used, 2), _top(now - long_w, by)))
    return out
