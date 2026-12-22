"""0.6.0: budget checks stay fast with millions of calls (running day totals)."""
import random
import sqlite3
import time

import pytest

from tokenhawk import budget, store, tracker
from tokenhawk.pricing import Usage


@pytest.fixture(autouse=True)
def tmp_home(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENHAWK_HOME", str(tmp_path))
    yield tmp_path
    tracker.unpatch()


def _raw(since, customer=None):
    sql, args = "SELECT COALESCE(SUM(cost_usd), 0) FROM calls WHERE ts >= ?", [since]
    if customer is not None:
        sql += " AND customer = ?"
        args.append(customer)
    with store.connect() as con:
        return round(con.execute(sql, args).fetchone()[0], 6)


def test_totals_match_the_calls_through_inserts_and_deletes():
    rnd = random.Random(4)
    now = time.time()
    for _ in range(400):
        store.record(Usage("openai", "m", 5, 0, 0, 5), rnd.choice([None, 0.001, 0.25, 1.5]),
                     customer=rnd.choice([None, "acme", "beta"]), ts=now - rnd.uniform(0, 70) * 86400)
    store.purge(before=now - 50 * 86400)
    store.purge(customer="beta")
    for p in ("today", "week", "month", "all"):
        for c in (None, "acme", "beta"):
            assert store.spent(store.period_start(p), c) == _raw(store.period_start(p), c)


def test_retention_keeps_totals_right(tmp_home):
    budget.set_retention(10)
    now = time.time()
    for d in (30, 20, 5, 1, 0):
        store.record(Usage("openai", "m", 1, 0, 0, 1), 1.0, ts=now - d * 86400)
    with store.connect() as con:
        assert con.execute("SELECT COUNT(*) FROM calls").fetchone()[0] == 3
    assert store.spent(0) == 3.0 == _raw(0)


def test_old_database_gets_totals_once(tmp_home):
    con = sqlite3.connect(tmp_home / "usage.db")
    con.executescript(store._SCHEMA)
    now = time.time()
    con.executemany("INSERT INTO calls (ts, provider, model, input_tokens, cached_tokens, cache_write_tokens,"
                    " output_tokens, cost_usd, customer) VALUES (?,?,?,?,?,?,?,?,?)",
                    [(now - i * 3600, "openai", "m", 1, 0, 0, 1, 0.5, None) for i in range(48)])
    con.commit()
    con.close()
    store._ready.clear()
    assert store.spent(0) == 24.0
    assert store.spent(store.period_start("today")) == _raw(store.period_start("today"))


def test_odd_since_still_reads_the_calls():
    now = time.time()
    store.record(Usage("openai", "m", 1, 0, 0, 1), 2.0, ts=now - 30)
    store.record(Usage("openai", "m", 1, 0, 0, 1), 3.0, ts=now - 7200)
    assert store.spent(now - 60) == 2.0


def test_budget_check_is_fast_with_a_million_calls(tmp_home):
    store.connect().close()
    con = sqlite3.connect(tmp_home / "usage.db")
    now = time.time()
    con.executemany("INSERT INTO calls (ts, provider, model, input_tokens, cached_tokens, cache_write_tokens,"
                    " output_tokens, cost_usd) VALUES (?,?,?,?,?,?,?,?)",
                    ((now - (i % 2_000_000), "openai", "m", 1, 0, 0, 1, 0.001) for i in range(1_000_000)))
    con.commit()
    con.close()
    budget.set_budget(monthly=1_000_000)
    t = time.monotonic()
    for _ in range(20):
        budget.check_before_call()
    assert (time.monotonic() - t) / 20 < 0.05      # was about half a second at this size
    month = store.period_start("month")
    assert store.spent(month) == _raw(month)
