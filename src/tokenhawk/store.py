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
    cost_usd REAL, day TEXT
);
CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts);
"""

# Running totals per local day and customer, kept by the database itself on every insert and
# delete (retention and purge too), so a budget check reads a few rows, not every call this month.
_TOTALS = """
CREATE TABLE IF NOT EXISTS day_totals (
    day TEXT NOT NULL, customer TEXT NOT NULL, calls INTEGER NOT NULL, cost_usd REAL NOT NULL,
    PRIMARY KEY (day, customer)
);
CREATE TRIGGER IF NOT EXISTS calls_add AFTER INSERT ON calls BEGIN
    INSERT INTO day_totals (day, customer, calls, cost_usd)
    VALUES (COALESCE(NEW.day, date(NEW.ts, 'unixepoch', 'localtime')), COALESCE(NEW.customer, char(0)), 1, COALESCE(NEW.cost_usd, 0))
    ON CONFLICT (day, customer) DO UPDATE SET calls = calls + 1, cost_usd = cost_usd + excluded.cost_usd;
END;
CREATE TRIGGER IF NOT EXISTS calls_remove AFTER DELETE ON calls BEGIN
    UPDATE day_totals SET calls = calls - 1, cost_usd = cost_usd - COALESCE(OLD.cost_usd, 0)
    WHERE day = COALESCE(OLD.day, date(OLD.ts, 'unixepoch', 'localtime')) AND customer = COALESCE(OLD.customer, char(0));
    DELETE FROM day_totals WHERE day = COALESCE(OLD.day, date(OLD.ts, 'unixepoch', 'localtime'))
        AND customer = COALESCE(OLD.customer, char(0)) AND calls <= 0;
END;
"""


_ready: set = set()   # database files already checked in this process


def connect() -> sqlite3.Connection:
    path = home() / "usage.db"
    con = sqlite3.connect(path, timeout=30)   # many processes may write: wait for the lock
    con.execute("PRAGMA secure_delete = ON")  # deleted rows are overwritten, not left in free pages
    if str(path) in _ready and path.exists():
        return con
    con.executescript(_SCHEMA)
    cols = {r[1] for r in con.execute("PRAGMA table_info(calls)")}
    if "customer" not in cols:  # databases created before 0.3.0
        con.execute("ALTER TABLE calls ADD COLUMN customer TEXT")
    if "day" not in cols:
        # Since 0.6.2 each call keeps the day it was counted under. Before, deleting it on a machine in another time zone
        # took it off the wrong day. Checked again under the lock, as two programs may start at once.
        level, con.isolation_level = con.isolation_level, None
        con.execute("BEGIN IMMEDIATE")
        if "day" not in {r[1] for r in con.execute("PRAGMA table_info(calls)")}:
            con.execute("ALTER TABLE calls ADD COLUMN day TEXT")
            con.execute("DROP TRIGGER IF EXISTS calls_add")
            con.execute("DROP TRIGGER IF EXISTS calls_remove")
            con.execute("UPDATE calls SET day = date(ts, 'unixepoch', 'localtime')")
            con.execute("DROP TABLE IF EXISTS day_totals")       # added again below, from the calls
        con.execute("COMMIT")
        con.isolation_level = level
    has_totals = con.execute("SELECT 1 FROM sqlite_master WHERE name = 'day_totals'").fetchone()
    if not has_totals:  # databases created before 0.6.0: add the totals once, from the calls
        con.executescript("BEGIN IMMEDIATE;" + _TOTALS +
                          "DELETE FROM day_totals;"
                          "INSERT INTO day_totals (day, customer, calls, cost_usd) "
                          "SELECT COALESCE(day, date(ts, 'unixepoch', 'localtime')), COALESCE(customer, char(0)), COUNT(*), "
                          "COALESCE(SUM(cost_usd), 0) FROM calls GROUP BY 1, 2;"
                          "COMMIT;")
    _ready.add(str(path))
    return con


def record(u: Usage, cost: Optional[float], tag: Optional[str] = None, ts: Optional[float] = None,
           customer: Optional[str] = None) -> None:
    when = ts or time.time()
    with connect() as con:
        con.execute(
            "INSERT INTO calls (ts, provider, model, tag, customer, input_tokens, cached_tokens,"
            " cache_write_tokens, output_tokens, cost_usd, day)"
            " VALUES (?,?,?,?,?,?,?,?,?,?, date(?, 'unixepoch', 'localtime'))",
            (when, u.provider, u.model, tag, customer, u.input_tokens, u.cached_tokens,
             u.cache_write_tokens, u.output_tokens, cost, when),
        )
        days = retention_days()
        if days:  # only when you set a retention period: tokenhawk retention --days N
            con.execute("DELETE FROM calls WHERE ts < ?", (time.time() - days * 86400,))


def retention_days() -> Optional[float]:
    """The retention period in days from config.json, or None (keep everything, the default)."""
    from . import budget
    days = budget.get().get("retention_days")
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
            if customer is not None and not con.execute("SELECT 1 FROM calls WHERE customer = ? LIMIT 1", (customer,)).fetchone():
                con.execute("DELETE FROM day_totals WHERE customer = ?", (customer,))     # nothing about them stays behind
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


def _local_midnight(ts: float) -> bool:
    d = datetime.fromtimestamp(ts)
    return (d.hour, d.minute, d.second, d.microsecond) == (0, 0, 0, 0)


def spent(since: float, customer: Optional[str] = None) -> float:
    """Cost since `since`. From a local midnight (today, this week, this month: what budgets
    use) it reads the running day totals, so it stays fast with millions of calls."""
    if since <= 0 or _local_midnight(since):
        sql, args = "SELECT COALESCE(SUM(cost_usd), 0) FROM day_totals", []
        if since > 0:
            sql += " WHERE day >= date(?, 'unixepoch', 'localtime')"
            args.append(since)
        if customer is not None:
            sql += (" AND" if args else " WHERE") + " customer = ?"
            args.append(customer)
    else:
        sql, args = "SELECT COALESCE(SUM(cost_usd), 0) FROM calls WHERE ts >= ?", [since]
        if customer is not None:
            sql += " AND customer = ?"
            args.append(customer)
    with connect() as con:
        (total,) = con.execute(sql, args).fetchone()
    return round(float(total), 6)   # running totals add and subtract; drop float dust (a millionth of a dollar)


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
