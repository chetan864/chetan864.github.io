"""Lego 7 - runaway protection.

run_budget(): cap one agent task (dollars and/or calls), not just the day.
Loop guard: stop the same request repeated over and over, or a burst of calls per minute.

    with tokenhawk.run_budget(0.50, max_calls=40):
        answer = agent.run(question)      # BudgetExceeded is raised before the call that would overspend

    tokenhawk.set_loop_guard(repeats=5, per_minute=60, action="block")
"""
from __future__ import annotations

import collections
import contextlib
import contextvars
import hashlib
import json
import time
import warnings
from dataclasses import dataclass, field
from typing import Any, Iterator, Optional

from . import budget, hooks
from .budget import BudgetExceeded


class RunawayStopped(BudgetExceeded):
    """Base class: TokenHawk stopped a call to protect you from a runaway agent."""


class RunBudgetExceeded(RunawayStopped):
    """A run_budget() limit (dollars or calls) is used up."""


class LoopDetected(RunawayStopped):
    """The loop guard saw the same request repeated, or too many calls per minute."""


class LoopWarning(UserWarning):
    pass


# ------------------------------------------------------------------ run budgets

@dataclass
class Run:
    limit: Optional[float] = None
    max_calls: Optional[int] = None
    name: Optional[str] = None
    spent: float = 0.0
    calls: int = 0           # calls that returned and were counted
    attempts: int = 0        # calls the agent tried to make, failed and blocked ones included (max_calls counts these)
    blocked_at: Optional[int] = None
    reason: Optional[str] = None
    unpriced: int = 0
    _events: set = field(default_factory=set, repr=False)

    @property
    def blocked(self) -> bool:
        return self.blocked_at is not None

    def _label(self) -> str:
        return f"run '{self.name}'" if self.name else "this run"

    def check(self) -> None:
        self.attempts += 1
        msg = None
        if self.limit is not None and self.spent >= self.limit:
            msg = (f"tokenhawk: {self._label()} has spent ${self.spent:.4f} of its ${self.limit:.2f} budget "
                   f"after {self.calls} calls")
            kind = "budget"
        elif self.max_calls is not None and self.attempts > self.max_calls:
            msg = (f"tokenhawk: {self._label()} reached its limit of {self.max_calls} calls "
                   f"(failed and retried calls count too; ${self.spent:.4f} spent)")
            kind = "calls"
        if msg:
            if self.blocked_at is None:
                self.blocked_at, self.reason = self.attempts, kind
            if kind not in self._events:
                self._events.add(kind)
                hooks.emit({"type": "run_limit", "reason": kind, "run": self.name, "spent": self.spent,
                            "limit": self.limit, "calls": self.calls, "max_calls": self.max_calls})
            _note_block(kind)
            raise RunBudgetExceeded(msg)

    def charge(self, cost: Optional[float]) -> None:
        self.calls += 1
        if cost is None:
            self.unpriced += 1
        else:
            self.spent += cost


_runs: contextvars.ContextVar[tuple] = contextvars.ContextVar("tokenhawk_runs", default=())


@contextlib.contextmanager
def run_budget(limit: Optional[float] = None, max_calls: Optional[int] = None,
               name: Optional[str] = None) -> Iterator[Run]:
    """Cap the cost (USD) and/or number of LLM calls of everything inside the block.
    Runs can be nested; every enclosing run is charged. Async tasks started inside share the run."""
    if limit is None and max_calls is None:
        raise ValueError("give run_budget a limit (USD), max_calls, or both")
    if limit is not None and limit != float("inf"):
        budget.amount(limit, "run_budget's limit")
    if max_calls is not None and max_calls != max_calls or (max_calls or 0) < 0:
        raise ValueError("max_calls must be 0 or more")
    run = Run(limit=limit, max_calls=max_calls, name=name)
    token = _runs.set(_runs.get() + (run,))
    try:
        yield run
    finally:
        _runs.reset(token)


def active_runs() -> tuple:
    return _runs.get()


def charge(cost: Optional[float]) -> None:
    for run in _runs.get():
        run.charge(cost)


# ------------------------------------------------------------------ loop guard

LOOP_DEFAULTS = {"repeats": 5, "window": 60, "per_minute": None, "action": "block"}


def set_loop_guard(repeats: Optional[int] = 5, per_minute: Optional[int] = None, window: int = 60,
                   action: str = "block") -> dict:
    """Stop a request repeated `repeats` times within `window` seconds, and/or more than
    `per_minute` calls in 60 seconds. action: "block" (raise LoopDetected), "warn" or "off"."""
    if action not in ("block", "warn", "off"):
        raise ValueError("action must be 'block', 'warn' or 'off'")
    for name, v in (("repeats", repeats), ("per_minute", per_minute), ("window", window)):
        if v is None and name != "window":
            continue
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 1 <= v < float("inf"):
            raise ValueError(f"{name} must be 1 or more")
    cfg = budget.get(strict=True)
    if action == "off":
        cfg.pop("loop_guard", None)
    else:
        cfg["loop_guard"] = {"repeats": repeats, "window": int(window), "per_minute": per_minute, "action": action}
    budget.save(cfg)
    return cfg.get("loop_guard", {"action": "off"})


def loop_guard_config() -> Optional[dict]:
    lg = budget.get().get("loop_guard")
    return {**LOOP_DEFAULTS, **lg} if lg else None


_recent: "collections.deque[tuple[float, Optional[str]]]" = collections.deque(maxlen=10_000)
_warned: set = set()


def fingerprint(kwargs: dict) -> Optional[str]:
    """A hash of the request (model, messages, tools...). Only the hash is kept, never the text."""
    try:
        clean = {k: v for k, v in kwargs.items()
                 if k not in ("stream", "stream_options", "timeout", "extra_headers", "extra_query", "extra_body")}
        blob = json.dumps(clean, sort_keys=True, default=repr)
        return hashlib.sha1(blob.encode()).hexdigest()
    except Exception:  # noqa: BLE001
        return None


def _loop_check(fp: Optional[str], now: Optional[float] = None) -> None:
    cfg = loop_guard_config()
    if not cfg:
        return
    now = time.time() if now is None else now
    _recent.append((now, fp))
    problem = None
    if cfg.get("repeats") and fp is not None:
        window = cfg.get("window") or 60
        same = sum(1 for t, f in _recent if f == fp and now - t <= window)
        if same >= cfg["repeats"]:
            problem = ("repeat", f"tokenhawk: the same request was sent {same} times in {window}s - "
                                 "looks like a retry loop or a stuck agent")
    if problem is None and cfg.get("per_minute"):
        n = sum(1 for t, _ in _recent if now - t <= 60)
        if n > cfg["per_minute"]:
            problem = ("rate", f"tokenhawk: {n} LLM calls in the last minute (limit {cfg['per_minute']}) - "
                               "looks like a runaway agent")
    if problem is None:
        return
    kind, msg = problem
    key = (kind, fp if kind == "repeat" else int(now // 60))
    if key not in _warned:
        _warned.add(key)
        hooks.emit({"type": "loop", "reason": kind, "message": msg, "action": cfg["action"]})
        if cfg["action"] == "warn":
            warnings.warn(msg, LoopWarning, stacklevel=4)
    if cfg["action"] == "block":
        for run in _runs.get():
            if run.blocked_at is None:
                run.blocked_at, run.reason = run.attempts, "loop"
        _note_block("loop")
        raise LoopDetected(msg)


def _note_block(reason: str) -> None:
    from . import chaos           # tell a running chaos test that something was blocked
    chaos.note_block(reason)


def reset_loop_history() -> None:
    _recent.clear()
    _warned.clear()


def before_call(fp: Optional[str] = None) -> None:
    for run in _runs.get():
        run.check()
    _loop_check(fp)
