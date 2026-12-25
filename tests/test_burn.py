import time

import pytest

import tokenhawk
from tokenhawk import budget, burn, store
from tokenhawk.cli import main


@pytest.fixture(autouse=True)
def tmp_home(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENHAWK_HOME", str(tmp_path))


def _call(cost, ago, tag="chat", customer=None):
    store.record(tokenhawk.Usage("openai", "gpt-4o", 1, 0, 0, 1), cost, tag=tag, customer=customer,
                 ts=time.time() - ago)


def test_no_budget_no_alert():
    _call(100.0, 60)
    assert burn.basis() is None
    assert burn.check() == []


def test_on_pace_is_quiet():
    budget.set_budget(monthly=30.0)          # $1 a day is the even pace
    _call(0.5, 3600)                         # half a day's money in 3 days window
    assert burn.check() == []


def test_runaway_pages_fast_and_names_the_spender():
    budget.set_budget(monthly=30.0)          # pace: $0.0417 an hour
    for i in range(10):
        _call(0.2, 60 + i * 10, tag="agent-x")   # $2 in the last few minutes
    _call(0.01, 120, tag="chat")
    alerts = burn.check()
    assert alerts and alerts[0].severity == "page" and alerts[0].threshold == 14.4
    assert alerts[0].top[0][0] == "agent-x"
    assert "agent-x" in alerts[0].line()


def test_old_spike_that_stopped_does_not_page():
    budget.set_budget(monthly=30.0)
    _call(2.0, 50 * 60)                      # big spend 50 minutes ago, nothing since
    sev = {a.threshold for a in burn.check()}
    assert 14.4 not in sev                   # the 5-minute window is quiet, so no 1h page


def test_daily_budget_basis():
    budget.set_budget(daily=24.0)            # $1 an hour pace
    assert burn.basis() == ("daily", 24.0, burn.DAY)
    assert burn.rate(14.4, 3600, 24.0, burn.DAY) == pytest.approx(14.4)


def test_cli_exit_codes(capsys):
    assert main(["burn"]) == 0
    budget.set_budget(monthly=30.0)
    assert main(["burn"]) == 0
    for i in range(10):
        _call(0.2, 60 + i * 10, tag="agent-x")
    assert main(["burn"]) == 2
    out = capsys.readouterr().out
    assert "PAGE" in out and "nothing was blocked" in out
