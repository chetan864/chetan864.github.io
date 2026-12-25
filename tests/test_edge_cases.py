"""One test per edge case found by Jhon Doe, our AI test agent (Dec 2026)."""
import csv
import io
import json
import sqlite3
import time
import warnings

import pytest

import tokenhawk
from tokenhawk import budget, chaos, cli, guard, paths, store, tracker


@pytest.fixture(autouse=True)
def fresh(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENHAWK_HOME", str(tmp_path / "th"))
    paths._said.clear()
    warnings.simplefilter("always")
    yield


@pytest.mark.parametrize("text,says", [('{"models": {"gpt-4o": {"input": 1, "output": 2}', "line 1"),
                                       ('{"models": {"gpt-4o": {"input": 1}}}', 'no "output"'), ("[]", "prices.json")])
def test_typo_in_prices_does_not_stop_tracking(text, says):
    (paths.home() / "prices.json").write_text(text)
    with pytest.warns(UserWarning, match="prices.json") as w:
        assert tokenhawk.record_usage("openai", "gpt-4o", 1000, 1000)
        tokenhawk.record_usage("openai", "gpt-4o", 1000, 1000)
    w = [x for x in w if issubclass(x.category, UserWarning)]        # Python 3.13 also notes database files that it closes itself
    assert len(w) == 1 and says in str(w[0].message) and store.spent(0) > 0


@pytest.mark.parametrize("text", ["", '{"daily": 5,}', "[1]"])
def test_damaged_settings_never_fail_an_ai_call(text, capsys):
    (paths.home() / "config.json").write_text(text)
    with pytest.warns(UserWarning, match="config.json"):
        tracker._before_call("x")
    tokenhawk.record_usage("openai", "gpt-4o", 10, 10)
    assert cli.main(["budget", "--daily", "5"]) == 1            # and it isn't overwritten
    assert "config.json" in capsys.readouterr().err and (paths.home() / "config.json").read_text() == text
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        paths._said.clear()
        tracker._before_call("x")


def test_damaged_database_warns_once_and_never_fails():
    (paths.home() / "usage.db").write_text("not a database at all, just some text " * 40)
    with pytest.warns(UserWarning, match="could not be recorded"):
        assert tokenhawk.record_usage("openai", "gpt-4o", 10, 10) is None
    assert cli.main(["report"]) == 1


@pytest.mark.skipif(not hasattr(time, "tzset"), reason="time zones can't be switched on Windows")
def test_purge_from_another_time_zone(monkeypatch):
    monkeypatch.setenv("TZ", "Asia/Kolkata")
    time.tzset()
    try:
        for h in range(0, 24, 3):
            ts = 1_790_000_000 + h * 3600
            store.record(tokenhawk.Usage("openai", "gpt-4o", 1, 0, 0, 1), 7.0, customer="TZ", ts=ts)
            store.record(tokenhawk.Usage("openai", "gpt-4o", 1, 0, 0, 1), 1.0, customer="other", ts=ts)
        monkeypatch.setenv("TZ", "America/Los_Angeles")
        time.tzset()
        store.purge(customer="TZ")
        assert store.spent(0) == 8.0 and store.spent(0, "TZ") == 0
        with store.connect() as con:
            assert not con.execute("SELECT 1 FROM day_totals WHERE customer = 'TZ'").fetchall()
    finally:
        monkeypatch.undo()
        time.tzset()


def test_old_database_is_upgraded_without_losing_money():
    db = paths.home() / "usage.db"
    con = sqlite3.connect(db)
    old = store._SCHEMA.replace(", day TEXT", "") + store._TOTALS.replace("COALESCE(NEW.day, date(NEW.ts, 'unixepoch', 'localtime'))",
          "date(NEW.ts, 'unixepoch', 'localtime')").replace("COALESCE(OLD.day, date(OLD.ts, 'unixepoch', 'localtime'))", "date(OLD.ts, 'unixepoch', 'localtime')")
    con.executescript(old)
    con.execute("INSERT INTO calls (ts, provider, model, customer, cost_usd) VALUES (1790000000, 'o', 'm', 'a', 2.5)")
    con.commit()
    con.close()
    store.record(tokenhawk.Usage("openai", "gpt-4o", 1, 0, 0, 1), 1.0, customer="a")
    assert store.spent(0) == 3.5
    store.purge()
    assert store.spent(0) == 0


@pytest.mark.parametrize("bad", ["nan", "inf", "-5"])
def test_impossible_budgets_are_refused(bad, capsys):
    assert cli.main(["budget", f"--daily={bad}", "--action", "block"]) == 1
    assert "0 or more" in capsys.readouterr().err and budget.get() == {}
    with pytest.raises(ValueError):
        with tokenhawk.run_budget(float(bad) if bad != "inf" else -1.0):
            pass
    with pytest.raises(ValueError):
        guard.set_loop_guard(repeats=0)


def test_negative_tokens_never_lower_the_bill():
    r = {"id": "n1", "model": "gpt-4o", "usage": {"prompt_tokens": 1000, "completion_tokens": 1,
                                                  "prompt_tokens_details": {"cached_tokens": 5_000_000}}}
    u = tokenhawk.track(r)
    assert u.input_tokens == 0 and store.spent(0) >= 0
    tokenhawk.record_usage("openai", "gpt-4o", -5_000_000, 0)
    assert store.spent(0) >= 0


def test_no_formulas_in_the_export(capsys):
    tokenhawk.record_usage("openai", "gpt-4o", 1, 1, customer='=HYPERLINK("http://evil","x")')
    capsys.readouterr()
    assert cli.main(["export"]) == 0
    row = list(csv.reader(io.StringIO(capsys.readouterr().out)))[1]
    assert row[-1].startswith("'=")


def test_chaos_does_not_pass_when_nothing_was_tested(capsys):
    r = chaos.chaos_test(lambda: 1)
    assert not r.passed and r.outcome == "not tested" and "No AI call" in r.hint

    def leaves():
        raise SystemExit(0)
    assert not chaos.chaos_test(leaves).passed


@pytest.mark.parametrize("args", [["retention", "--days", "0"], ["retention", "--days", "nan"]])
def test_retention_of_nothing_is_refused(args, capsys):
    assert cli.main(args) == 1 and "Retention set" not in capsys.readouterr().out


def test_everyday_slips_get_one_line(tmp_path, monkeypatch, capsys):
    f = tmp_path / "file"
    f.write_text("x")
    monkeypatch.setenv("TOKENHAWK_HOME", str(f))
    assert cli.main(["report"]) == 1 and "Traceback" not in capsys.readouterr().err
