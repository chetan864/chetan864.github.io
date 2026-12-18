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
    provider TEXT, model TEXT, tag TEXT, customer TEXT,
    input_tokens INTEGER, cached_tokens INTEGER, cache_write_tokens INTEGER, output_tokens INTEGER,
    cost_usd REAL
);
CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts);
"""


def connect() -> sqlite3.Connection:
    con = sqlite3.connect(home() / "usage.db")
    con.execute("PRAGMA secure_delete = ON")  # deleted rows are overwritten, not left in free pages
    con.executescript(_SCHEMA)
    cols = {r[1] for r in con.execute("PRAGMA table_info(calls)")}
    if "customer" not in cols:  # databases created before 0.3.0
        con.execute("ALTER TABLE calls ADD COLUMN customer TEXT")
    return con


def record(u: Usage, cost: Optional[float], tag: Optional[str] = None, ts: Optional[float] = None,
           customer: Optional[str] = None) -> None:
    with connect() as con:
        con.execute(
            "INSERT INTO calls (ts, provider, model, tag, customer, input_tokens, cached_tokens,"
            " cache_write_tokens, output_tokens, cost_usd) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (ts or time.time(), u.provider, u.model, tag, customer, u.input_tokens, u.cached_tokens,
             u.cache_write_tokens, u.output_tokens, cost),
        )
        days = retention_days()
        if days:  # only when you set a retention period: tokenhawk retention --days N
            con.execute("DELETE FROM calls WHERE ts < ?", (time.time() - days * 86400,))


def retention_days() -> Optional[float]:
    """The retention period in days from config.json, or None (keep everything, the default)."""
    import json
    f = home() / "config.json"
    try:
        days = json.loads(f.read_text()).get("retention_days") if f.exists() else None
    except (OSError, ValueError):
        return None
    return float(days) if isinstance(days, (int, float)) and days > 0 else None


def matching(before: Optional[float] = None, customer: Optional[str] = None) -> tuple[int, Optional[float], Optional[float]]:
    """(rows, oldest ts, newest ts) of the calls a purge with these filters would delete."""
    sql, args = _where(before, customer)
    with connect() as con:
        return con.execute(f"SELECT COUNT(*), MIN(ts), MAX(ts) FROM calls{sql}", args).fetchone()


def purge(before: Optional[float] = None, customer: Optional[str] = None) -> int:
    """Delete recorded calls older than `before` (epoch seconds) and/or for one customer.
    With neither, every call is deleted. The file is then compacted so nothing is left behind."""
    sql, args = _where(before, customer)
    con = connect()
    try:
        with con:
            n = con.execute(f"DELETE FROM calls{sql}", args).rowcount
        con.execute("VACUUM")
    finally:
        con.close()
    return n


def _where(before: Optional[float], customer: Optional[str]) -> tuple[str, list]:
    parts, args = [], []
    if before is not None:
        parts.append("ts < ?")
        args.append(before)
    if customer is not None:
        parts.append("customer = ?")
        args.append(customer)
    return (" WHERE " + " AND ".join(parts) if parts else ""), args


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


def spent(since: float, customer: Optional[str] = None) -> float:
    sql, args = "SELECT COALESCE(SUM(cost_usd), 0) FROM calls WHERE ts >= ?", [since]
    if customer is not None:
        sql += " AND customer = ?"
        args.append(customer)
    with connect() as con:
        (total,) = con.execute(sql, args).fetchone()
    return float(total)


def summary(since: float, by: str = "model") -> list[tuple]:
    if by not in ("model", "tag", "provider", "day", "customer"):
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
            " cached_tokens, cache_write_tokens, output_tokens, cost_usd, customer FROM calls WHERE ts >= ? ORDER BY ts",
            (since,),
        ).fetchall()
