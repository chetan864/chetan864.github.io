import sys
import types
import warnings
from types import SimpleNamespace as NS

import pytest

import tokenhawk
from tokenhawk import budget, cli, store, tracker
from tokenhawk.pricing import Usage, cost_usd, find_price
from tokenhawk.usage import from_response


@pytest.fixture(autouse=True)
def tmp_home(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENHAWK_HOME", str(tmp_path))
    yield tmp_path
    tracker.unpatch()


# ---- pricing -------------------------------------------------------------
def test_matching_exact_dated_and_unknown():
    assert find_price("gpt-4o")["input"] == 2.50
    assert find_price("gpt-4o-2024-08-06")["input"] == 2.50
    assert find_price("gpt-4o-mini")["input"] == 0.15          # longer key wins
    assert find_price("claude-sonnet-4-5-20250929")["input"] == 3.00
    assert find_price("models/gemini-2.5-flash")["input"] == 0.30
    assert find_price("claude-opus-5-7") is None                # unknown: never guessed
    assert find_price("gpt-9") is None


def test_cost_maths():
    # 1M in + 1M out on gpt-4o = 2.50 + 10.00
    assert cost_usd(Usage("openai", "gpt-4o", 1_000_000, 0, 0, 1_000_000)) == 12.50
    # Anthropic cache: 1M write at 1.25x, 1M read on Sonnet 4.6
    assert cost_usd(Usage("anthropic", "claude-sonnet-4-6", 0, 1_000_000, 1_000_000, 0)) == pytest.approx(3.75 + 0.30)


def test_long_context_tier():
    short = Usage("anthropic", "claude-haiku-5-5", 100_000, 0, 0, 0)
    long = Usage("anthropic", "claude-haiku-5-5", 100_001, 0, 0, 0)
    assert cost_usd(short) == pytest.approx(0.01)
    assert cost_usd(long) == pytest.approx(100_001 * 0.50 / 1e6)


def test_user_override(tmp_home):
    (tmp_home / "prices.json").write_text('{"models": {"my-local-model": {"input": 1, "output": 2}}}')
    assert cost_usd(Usage("x", "my-local-model", 1_000_000, 0, 0, 1_000_000)) == 3.0


# ---- usage parsing -------------------------------------------------------
def test_openai_chat_dict():
    r = {"model": "gpt-4o-2024-08-06", "usage": {"prompt_tokens": 1000, "completion_tokens": 200,
         "prompt_tokens_details": {"cached_tokens": 400}}}
    u = from_response(r)
    assert (u.provider, u.input_tokens, u.cached_tokens, u.output_tokens) == ("openai", 600, 400, 200)


def test_openai_responses_object():
    r = NS(model="gpt-5.4", usage=NS(input_tokens=500, output_tokens=50,
                                      input_tokens_details=NS(cached_tokens=100)))
    u = from_response(r)
    assert (u.input_tokens, u.cached_tokens, u.output_tokens) == (400, 100, 50)


def test_anthropic_object():
    r = NS(model="claude-opus-5-5", usage=NS(input_tokens=10, output_tokens=20,
                                             cache_read_input_tokens=300, cache_creation_input_tokens=40))
    u = from_response(r)
    assert (u.provider, u.input_tokens, u.cached_tokens, u.cache_write_tokens, u.output_tokens) == \
        ("anthropic", 10, 300, 40, 20)


def test_claude_in_openai_format_is_priced():
    # Claude through OpenAI-compatible APIs (OpenRouter, LiteLLM) reports prompt/completion tokens
    u = from_response({"model": "claude-sonnet-5-5", "usage": {"prompt_tokens": 1000, "completion_tokens": 100}})
    assert (u.input_tokens, u.output_tokens) == (1000, 100)
    assert cost_usd(u) == pytest.approx((1000 * 2 + 100 * 10) / 1e6)


def test_gemini_object_counts_thinking():
    r = NS(model_version="gemini-2.5-flash", usage_metadata=NS(prompt_token_count=1000,
           cached_content_token_count=200, candidates_token_count=100, thoughts_token_count=50))
    u = from_response(r)
    assert (u.provider, u.input_tokens, u.cached_tokens, u.output_tokens) == ("google", 800, 200, 150)


def test_gemini_dict_and_rest_json():
    u = from_response({"model": "gemini-2.5-flash", "usage_metadata": {"prompt_token_count": 1000, "candidates_token_count": 100}})
    assert (u.model, u.input_tokens, u.output_tokens) == ("gemini-2.5-flash", 1000, 100)
    r = from_response({"modelVersion": "gemini-2.5-flash", "usageMetadata": {"promptTokenCount": 900,
                       "cachedContentTokenCount": 100, "candidatesTokenCount": 50, "thoughtsTokenCount": 10}})
    assert (r.model, r.input_tokens, r.cached_tokens, r.output_tokens) == ("gemini-2.5-flash", 800, 100, 60)
    assert cost_usd(r) is not None


def test_no_usage_returns_none():
    assert from_response(NS(choices=[])) is None
    assert tokenhawk.track(object()) is None


# ---- store, tags, report -------------------------------------------------
def test_track_tag_and_report(capsys):
    r = {"model": "gpt-4o", "usage": {"prompt_tokens": 1_000_000, "completion_tokens": 0}}
    with tokenhawk.tag("support-bot"):
        tokenhawk.track(r)
    tokenhawk.track({"model": "mystery-model", "usage": {"prompt_tokens": 5, "completion_tokens": 5}})
    assert store.spent(0) == pytest.approx(2.50)
    by_tag = {row[0]: row for row in store.summary(0, "tag")}
    assert by_tag["support-bot"][4] == pytest.approx(2.50)
    assert cli.main(["report", "all", "--by", "tag"]) == 0
    out = capsys.readouterr().out
    assert "support-bot" in out and "$2.50" in out and "no price" in out


def test_export_csv(capsys):
    tokenhawk.track({"model": "gpt-4o", "usage": {"prompt_tokens": 10, "completion_tokens": 10}})
    cli.main(["export", "all"])
    lines = capsys.readouterr().out.strip().splitlines()
    assert lines[0].startswith("time,provider") and "gpt-4o" in lines[1]


# ---- budgets -------------------------------------------------------------
def test_budget_warns_then_blocks():
    budget.set_budget(daily=1.0, action="warn")
    big = {"model": "gpt-4o", "usage": {"prompt_tokens": 1_000_000, "completion_tokens": 0}}
    with pytest.warns(tokenhawk.BudgetWarning):
        tokenhawk.track(big)
    assert cli.main(["report"]) == 2          # non-zero exit for CI pipelines
    budget.set_budget(action="block")
    with pytest.raises(tokenhawk.BudgetExceeded):
        budget.check_before_call()


# ---- auto patch ----------------------------------------------------------
def _fake_sdk(monkeypatch):
    mod = types.ModuleType("fake_sdk")

    class Completions:
        def create(self, **kw):
            if kw.get("stream"):
                return iter(())
            return {"model": kw["model"], "usage": {"prompt_tokens": 1_000_000, "completion_tokens": 0}}

    mod.Completions = Completions
    monkeypatch.setitem(sys.modules, "fake_sdk", mod)
    monkeypatch.setattr(tracker, "_TARGETS", [("fake_sdk", "Completions", "create", False, False)])
    return Completions


def test_patch_tracks_and_blocks(monkeypatch):
    Completions = _fake_sdk(monkeypatch)
    assert tokenhawk.patch() == ["fake_sdk.Completions.create"]
    assert tokenhawk.patch() == ["fake_sdk.Completions.create"]  # idempotent
    Completions().create(model="gpt-4o")
    with pytest.warns(tokenhawk.tracker.StreamUsageWarning):
        list(Completions().create(model="gpt-4o", stream=True))  # stream without usage: warned, not counted
    assert store.spent(0) == pytest.approx(2.50)
    budget.set_budget(daily=2.0, action="block")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        with pytest.raises(tokenhawk.BudgetExceeded):
            Completions().create(model="gpt-4o")
    tokenhawk.unpatch()
    assert not getattr(Completions.create, "_tokenhawk", False)


def test_tracking_errors_never_break_caller(monkeypatch):
    monkeypatch.setattr(store, "record", lambda *a, **k: 1 / 0)
    assert tokenhawk.track({"model": "gpt-4o", "usage": {"prompt_tokens": 1, "completion_tokens": 1}}) is None


# ---- pro boundary ------------------------------------------------------
def test_dashboard_needs_pro(capsys, monkeypatch):
    monkeypatch.setitem(sys.modules, "tokenhawk_pro", None)   # behave as if Pro is not installed
    assert cli.main(["dashboard"]) == 3
    assert "TokenHawk Pro" in capsys.readouterr().err
    assert not hasattr(tokenhawk, "dashboard")


# ---- customers (0.3.0) ---------------------------------------------------
def test_cost_per_customer_and_spend_api(capsys):
    big = {"model": "gpt-4o", "usage": {"prompt_tokens": 1_000_000, "completion_tokens": 0}}
    with tokenhawk.tag("support-bot", customer="acme"):
        tokenhawk.track(big)
        with tokenhawk.tag(customer="globex"):          # nested: customer changes, tag stays
            tokenhawk.track(big)
    tokenhawk.track(big, customer="acme")
    assert tokenhawk.spend("all", customer="acme") == pytest.approx(5.0)
    assert tokenhawk.spend("all", customer="globex") == pytest.approx(2.5)
    assert tokenhawk.spend("all") == pytest.approx(7.5)
    by_c = {r[0]: r[4] for r in store.summary(0, "customer")}
    assert by_c == pytest.approx({"acme": 5.0, "globex": 2.5})
    assert {r[0] for r in store.summary(0, "tag")} == {"support-bot", "-"}
    assert cli.main(["report", "all", "--by", "customer"]) == 0
    assert "acme" in capsys.readouterr().out
    cli.main(["export", "all"])
    out = capsys.readouterr().out.splitlines()
    assert out[0].endswith(",customer") and out[1].endswith(",acme")


def test_old_database_is_upgraded(tmp_home):
    import sqlite3
    con = sqlite3.connect(tmp_home / "usage.db")
    con.execute("CREATE TABLE calls (id INTEGER PRIMARY KEY, ts REAL NOT NULL, provider TEXT, model TEXT, tag TEXT,"
                " input_tokens INTEGER, cached_tokens INTEGER, cache_write_tokens INTEGER, output_tokens INTEGER,"
                " cost_usd REAL)")
    con.execute("INSERT INTO calls (ts, provider, model, tag, cost_usd) VALUES (1, 'openai', 'gpt-4o', 'old', 1.0)")
    con.commit(); con.close()
    tokenhawk.track({"model": "gpt-4o", "usage": {"prompt_tokens": 10, "completion_tokens": 0}}, customer="new")
    assert tokenhawk.spend("all") == pytest.approx(1.0 + 25e-6)


def test_hooks_run_and_can_block(monkeypatch):
    seen = []
    def before(ctx):
        if ctx["customer"] == "blocked":
            raise tokenhawk.BudgetExceeded("customer over budget")
    monkeypatch.setattr(tokenhawk.hooks, "before_call", [before])
    monkeypatch.setattr(tokenhawk.hooks, "after_record", [lambda r: seen.append((r["customer"], r["cost"])),
                                                          lambda r: 1 / 0])   # a broken add-on is ignored
    Completions = _fake_sdk(monkeypatch)
    tokenhawk.patch()
    with tokenhawk.tag(customer="ok"):
        Completions().create(model="gpt-4o")
    assert seen == [("ok", pytest.approx(2.5))]
    with tokenhawk.tag(customer="blocked"):
        with pytest.raises(tokenhawk.BudgetExceeded):
            Completions().create(model="gpt-4o")


def test_same_response_id_is_counted_once():
    r = {"id": "chatcmpl-dup-1", "model": "gpt-4o", "usage": {"prompt_tokens": 1000, "completion_tokens": 10}}
    assert tokenhawk.track(r) is not None
    assert tokenhawk.track(r) is None                     # patched SDK + callback must not double count
    assert tokenhawk.record_usage("openai", "gpt-4o", 1000, 10, response_id="chatcmpl-dup-1") is None
    assert len(store.rows(0)) == 1


def test_record_usage_prices_and_tags():
    u = tokenhawk.record_usage("anthropic", "claude-sonnet-4-5", input_tokens=1_000_000, output_tokens=0,
                               tag="bot", customer="acme")
    assert u.provider == "anthropic" and u.input_tokens == 1_000_000
    assert tokenhawk.spend("all", customer="acme") > 0
    assert store.rows(0)[0][3] == "bot"


def test_check_budget_blocks():
    tokenhawk.set_budget(daily=0.01, action="block")
    tokenhawk.record_usage("openai", "gpt-4o", 1_000_000, 0)
    with pytest.raises(tokenhawk.BudgetExceeded):
        tokenhawk.check_budget()


def test_gpt_6_3_astra_price_and_long_tier():
    # OpenAI pricing page, Dec 2026: $8 in, $0.40 cached, $40 out; above 272K input the whole request is $16 / $0.80 / $60
    assert find_price("gpt-6.3-astra")["input"] == 8.0
    assert find_price("openai/gpt-6.3-astra") is not None
    assert cost_usd(Usage("openai", "gpt-6.3-astra", 1_000_000 - 200_000, 0, 0, 0)) is not None
    short = Usage("openai", "gpt-6.3-astra", 200_000, 72_000, 0, 10_000)
    assert cost_usd(short) == pytest.approx((200_000 * 8 + 72_000 * 0.4 + 10_000 * 40) / 1e6)
    long = Usage("openai", "gpt-6.3-astra", 200_001, 72_000, 0, 10_000)
    assert cost_usd(long) == pytest.approx((200_001 * 16 + 72_000 * 0.8 + 10_000 * 60) / 1e6)
