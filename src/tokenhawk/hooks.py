"""Extension points for add-ons such as TokenHawk Pro. Add-ons append functions here.

before_call(context)  - runs before each SDK call; may raise BudgetExceeded to stop the call.
after_record(record)  - runs after each call is recorded; must not slow the app down.
context / record are dicts with keys: tag, customer (and usage, cost for after_record).
"""
from __future__ import annotations

from typing import Callable, List

from .budget import BudgetExceeded

before_call: List[Callable[[dict], None]] = []
after_record: List[Callable[[dict], None]] = []


def run_before(context: dict) -> None:
    for fn in list(before_call):
        try:
            fn(context)
        except BudgetExceeded:
            raise
        except Exception:  # noqa: BLE001 - an add-on problem must never break the caller
            pass


def run_after(record: dict) -> None:
    for fn in list(after_record):
        try:
            fn(record)
        except Exception:  # noqa: BLE001
            pass

# on_event(event) - runaway protection events: {"type": "loop" | "run_limit", ...}. Used for Slack alerts.
on_event: List[Callable[[dict], None]] = []


def emit(event: dict) -> None:
    for fn in list(on_event):
        try:
            fn(event)
        except Exception:  # noqa: BLE001
            pass
