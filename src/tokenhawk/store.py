"""Lego 3 - local SQLite store (<TOKENHAWK_HOME>/usage.db). Token counts and cost only."""
from __future__ import annotations

import sqlite3
import time
from datetime import datetime, timedelta
from typing import Optional

from .paths import home
from .pricing import Usage

_SCHEMA = """
CREATE TABLE IF NOT EXISTS calls (
    id INTEGER PRIMARY KEY,
    ts REAL NOT NULL,
    provider TEXT, model TEXT, tag TEXT,
    input_tokens INTEGER, cached_tokens INTEGER, cache_write_tokens INTEGER, output_tokens INTEGER,
    cost_usd REAL
);
CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts);
"""


def connect() -> sqlite3.Connection:
    con = sqlite3.connect(home() / "usage.db")
    con.executescript(_SCHEMA)
    return con


def record(u: Usage, cost: Optional[float], tag: Optional[str] = None, ts: Optional[float] = None) -> None:
    with connect() as con:
        con.execute(
            "INSERT INTO calls (ts, provider, model, tag, input_tokens, cached_tokens,"
            " cache_write_tokens, output_tokens, cost_usd) VALUES (?,?,?,?,?,?,?,?,?)",
            (ts or time.time(), u.provider, u.model, tag, u.input_tokens, u.cached_tokens,
             u.cache_write_tokens, u.output_tokens, cost),
        )


def period_start(period: str) -> float:
    """Start of the period in this machine's local time, as epoch seconds."""
    now = datetime.now()
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "today":
        return midnight.timestamp()
    if period == "week":
        return (midnight - timedelta(days=midnight.weekday())).timestamp()
    if period == "month":
        return midnight.replace(day=1).timestamp()
    if period == "all":
        return 0.0
    raise ValueError(f"unknown period: {period}")


def spent(since: float) -> float:
    with connect() as con:
        (total,) = con.execute("SELECT COALESCE(SUM(cost_usd), 0) FROM calls WHERE ts >= ?", (since,)).fetchone()
    return float(total)


def summary(since: float, by: str = "model") -> list[tuple]:
    if by not in ("model", "tag", "provider", "day"):
        raise ValueError(f"cannot group by {by}")
    key = "date(ts, 'unixepoch', 'localtime')" if by == "day" else f"COALESCE({by}, '-')"
    sql = f"""
        SELECT {key} AS k, COUNT(*), SUM(input_tokens + cached_tokens + cache_write_tokens),
               SUM(output_tokens), COALESCE(SUM(cost_usd), 0),
               SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END)
        FROM calls WHERE ts >= ? GROUP BY k ORDER BY {"k" if by == "day" else "5 DESC"}"""
    with connect() as con:
        return con.execute(sql, (since,)).fetchall()


def rows(since: float) -> list[tuple]:
    with connect() as con:
        return con.execute(
            "SELECT datetime(ts, 'unixepoch', 'localtime'), provider, model, tag, input_tokens,"
            " cached_tokens, cache_write_tokens, output_tokens, cost_usd FROM calls WHERE ts >= ? ORDER BY ts",
            (since,),
        ).fetchall()
