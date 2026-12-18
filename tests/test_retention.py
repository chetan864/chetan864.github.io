"""Retention and deletion (0.5.0): nothing is deleted unless you ask."""
import sqlite3
import time

import pytest

import tokenhawk
from tokenhawk import budget, cli, store, tracker
from tokenhawk.pricing import Usage


@pytest.fixture(autouse=True)
def tmp_home(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENHAWK_HOME", str(tmp_path))
    yield tmp_path
    tracker.unpatch()


def _add(days_ago, customer=None):
    store.record(Usage("openai", "gpt-4o", 10, 0, 0, 10), 0.01, customer=customer,
                 ts=time.time() - days_ago * 86400)


def _count():
    with store.connect() as con:
        return con.execute("SELECT COUNT(*) FROM calls").fetchone()[0]


def test_default_keeps_everything(capsys):
    _add(400)
    _add(1)
    assert store.retention_days() is None
    assert _count() == 2
    assert cli.main(["retention"]) == 0
    assert "Retention off" in capsys.readouterr().out


def test_purge_is_a_dry_run_without_yes(capsys):
    _add(100)
    _add(1)
    assert cli.main(["purge", "--older-than", "30"]) == 0
    out = capsys.readouterr().out
    assert "Would delete 1" in out and "Nothing was deleted" in out
    assert _count() == 2
    assert cli.main(["purge", "--older-than", "30", "--yes"]) == 0
    assert "Deleted 1" in capsys.readouterr().out
    assert _count() == 1


def test_purge_one_customer_and_all(capsys):
    _add(1, "acme")
    _add(1, "acme")
    _add(1, "globex")
    assert cli.main(["purge", "--customer", "acme", "--yes"]) == 0
    assert _count() == 1
    with store.connect() as con:
        assert con.execute("SELECT customer FROM calls").fetchone()[0] == "globex"
    assert cli.main(["purge", "--all", "--yes"]) == 0
    assert _count() == 0


def test_purge_needs_a_filter(capsys):
    _add(1)
    assert cli.main(["purge", "--yes"]) == 1
    assert _count() == 1


def test_retention_deletes_old_calls_as_new_ones_arrive(capsys):
    _add(100)
    assert cli.main(["retention", "--days", "30"]) == 0
    out = capsys.readouterr().out
    assert "1 call(s) are already older" in out
    assert _count() == 1           # setting it deletes nothing by itself
    tokenhawk.track({"model": "gpt-4o", "usage": {"prompt_tokens": 1, "completion_tokens": 1}})
    assert _count() == 1           # the 100-day-old call went, the new one stayed
    # purge with no filter uses the retention period
    _add(45)
    assert cli.main(["purge", "--yes"]) == 0
    assert "older than 30 days" in capsys.readouterr().out


def test_retention_off_and_kept_with_budget():
    budget.set_retention(90)
    budget.set_budget(daily=5)
    assert store.retention_days() == 90 and budget.get()["daily"] == 5
    budget.set_retention(None)
    assert store.retention_days() is None and budget.get()["daily"] == 5
    with pytest.raises(ValueError):
        budget.set_retention(0.5)


def test_deleted_rows_leave_no_text_behind(tmp_home):
    _add(100, "secret-customer-name")
    store.purge(time.time() - 30 * 86400)
    assert b"secret-customer-name" not in (tmp_home / "usage.db").read_bytes()
