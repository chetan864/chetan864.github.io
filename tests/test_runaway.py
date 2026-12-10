"""Runaway protection (run_budget, loop guard) and cost chaos tests, against the real SDKs."""
import asyncio
import json

import pytest

import tokenhawk
from tokenhawk import chaos, guard, hooks, store, tracker

httpx = pytest.importorskip("httpx")
openai = pytest.importorskip("openai")


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENHAWK_HOME", str(tmp_path))
    guard.reset_loop_history()
    yield tmp_path
    tracker.unpatch()
    guard.reset_loop_history()


def openai_client(counter=None, prompt=100_000, out=1000):
    def handler(req):
        if counter is not None:
            counter.append(1)
        return httpx.Response(200, json={
            "id": f"chatcmpl-{len(counter or [])}-{id(req)}", "object": "chat.completion", "created": 0,
            "model": "gpt-4o", "choices": [{"index": 0, "finish_reason": "stop",
                                            "message": {"role": "assistant", "content": "ok"}}],
            "usage": {"prompt_tokens": prompt, "completion_tokens": out, "total_tokens": prompt + out}})
    return openai.OpenAI(api_key="x", max_retries=0, http_client=httpx.Client(transport=httpx.MockTransport(handler)))


# ------------------------------------------------------------------ run_budget

def test_run_budget_blocks_the_call_that_would_overspend():
    tokenhawk.patch()
    sent = []
    client = openai_client(sent)            # each call: 100k in + 1k out on gpt-4o = $0.26
    with tokenhawk.run_budget(0.50, name="task") as run:
        for _ in range(2):
            client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": str(_)}])
        with pytest.raises(tokenhawk.RunBudgetExceeded, match="run 'task' has spent"):
            client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": "3"}])
    assert len(sent) == 2 and run.calls == 2 and run.blocked_at == 3 and run.reason == "budget"
    assert run.spent == pytest.approx(0.52)
    assert isinstance(tokenhawk.RunBudgetExceeded("x"), tokenhawk.BudgetExceeded)   # one except catches all
    client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": "after"}])  # outside: fine
    assert len(store.rows(0)) == 3


def test_run_budget_max_calls_and_nesting():
    tokenhawk.patch()
    client = openai_client([], prompt=10, out=1)
    with tokenhawk.run_budget(max_calls=5) as outer:
        with tokenhawk.run_budget(max_calls=2) as inner:
            for _ in range(2):
                client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": f"a{_}"}])
            with pytest.raises(tokenhawk.RunBudgetExceeded, match="limit of 2 calls"):
                client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": "b"}])
        client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": "c"}])
    assert inner.calls == 2 and outer.calls == 3


def test_run_budget_is_shared_by_async_tasks():
    tokenhawk.patch()

    def handler(req):
        return httpx.Response(200, json={
            "id": f"c{id(req)}", "object": "chat.completion", "created": 0, "model": "gpt-4o",
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": "ok"}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 1, "total_tokens": 11}})
    client = openai.AsyncOpenAI(api_key="x", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))

    async def main():
        with tokenhawk.run_budget(max_calls=10) as run:
            await asyncio.gather(*[client.chat.completions.create(
                model="gpt-4o", messages=[{"role": "user", "content": str(i)}]) for i in range(4)])
        return run
    assert asyncio.run(main()).calls == 4


# ------------------------------------------------------------------ loop guard

def test_loop_guard_blocks_repeated_request_and_emits_event(monkeypatch):
    tokenhawk.patch()
    events = []
    monkeypatch.setattr(hooks, "on_event", [events.append])
    tokenhawk.set_loop_guard(repeats=3, action="block")
    sent = []
    client = openai_client(sent, prompt=10, out=1)
    same = {"model": "gpt-4o", "messages": [{"role": "user", "content": "Return valid JSON"}]}
    client.chat.completions.create(**same)
    client.chat.completions.create(**same)
    with pytest.raises(tokenhawk.LoopDetected, match="same request was sent 3 times"):
        client.chat.completions.create(**same)
    assert len(sent) == 2
    client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": "different"}])
    assert events and events[0]["type"] == "loop" and events[0]["reason"] == "repeat"
    assert "Return valid JSON" not in json.dumps(guard.budget.get())       # only hashes, never text


def test_loop_guard_per_minute_warn_and_off():
    tokenhawk.patch()
    tokenhawk.set_loop_guard(repeats=None, per_minute=3, action="warn")
    client = openai_client([], prompt=10, out=1)
    with pytest.warns(guard.LoopWarning, match="calls in the last minute"):
        for i in range(5):
            client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": str(i)}])
    tokenhawk.set_loop_guard(action="off")
    assert guard.loop_guard_config() is None


# ------------------------------------------------------------------ chaos: OpenAI chat agents

TOOLS = [{"type": "function", "function": {"name": "search", "parameters": {
    "type": "object", "properties": {"q": {"type": "string"}, "k": {"type": "integer"}}, "required": ["q"]}}}]


def agent_loop(question, catch_budget=True, step_cap=None):
    """A typical tool-calling agent: call the model, run tools, repeat until it answers."""
    client = openai.OpenAI(max_retries=0)
    messages = [{"role": "user", "content": question}]
    steps = 0
    while True:
        steps += 1
        if step_cap and steps > step_cap:
            return "Sorry, that took too many steps."
        try:
            resp = client.chat.completions.create(model="gpt-4o", messages=messages, tools=TOOLS)
        except tokenhawk.BudgetExceeded:
            if catch_budget:
                return "Sorry, I can't finish this request right now."
            raise
        msg = resp.choices[0].message
        if not msg.tool_calls:
            return msg.content
        messages.append({"role": "assistant", "content": None, "tool_calls": [t.model_dump() for t in msg.tool_calls]})
        for t in msg.tool_calls:
            args = json.loads(t.function.arguments)
            messages.append({"role": "tool", "tool_call_id": t.id, "content": f"results for {args['q']} " * 200})


def stubborn_agent(question):
    """Retries on any error, forever."""
    client = openai.OpenAI(max_retries=0)
    while True:
        try:
            content = client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": question}],
                                                     tools=TOOLS).choices[0].message.content
            if content:
                return content
        except Exception:  # noqa: BLE001
            continue


def test_chaos_cost_spiral_handled_is_a_pass(home):
    r = tokenhawk.chaos_test(agent_loop, "refund policy?", budget=0.05, runs_per_day=1000)
    assert r.passed and r.outcome == "handled", r
    assert r.blocked_at and r.blocked_at > 1 and r.simulated_cost >= 0.05
    assert r.worst_case_per_day == pytest.approx(r.simulated_cost * 1000)
    assert store.rows(0) == []                             # nothing written to the real history
    assert tracker._patched == []                          # patch undone afterwards


def test_chaos_cost_spiral_uncaught_budget_is_a_crash():
    r = tokenhawk.chaos_test(agent_loop, "refund policy?", catch_budget=False, budget=0.05)
    assert not r.passed and r.outcome == "crashed" and "RunBudgetExceeded" in r.error
    assert r.where and r.where.startswith("test_runaway.py:") and "agent_loop" in r.where
    assert "graceful reply" in r.hint


def test_chaos_step_cap_is_under_budget_pass():
    r = tokenhawk.chaos_test(agent_loop, "q", step_cap=3, budget=5.0)
    assert r.passed and r.outcome == "under budget" and r.attempts == 3


def test_chaos_runaway_agent_is_stopped_safely():
    r = tokenhawk.chaos_test(stubborn_agent, "q", budget=0.01, max_calls=30)
    assert not r.passed and r.outcome == "runaway" and r.attempts == 31
    assert "Kept calling after it was blocked" in r.hint


def test_chaos_async_agent_and_unknown_scenario():
    async def agent(q):
        client = openai.AsyncOpenAI(max_retries=0)
        try:
            for _ in range(100):
                await client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": q * 500}],
                                                     tools=TOOLS)
        except tokenhawk.BudgetExceeded:
            return "stopped"
    r = tokenhawk.chaos_test(agent, "q", budget=0.02)
    assert r.passed and r.outcome == "handled"
    with pytest.raises(ValueError, match="TokenHawk Pro adds more"):
        tokenhawk.chaos_test(agent, "q", scenario="nope")


def test_chaos_streaming_is_reported_unsupported():
    def agent(q):
        openai.OpenAI().chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": q}], stream=True)
    r = tokenhawk.chaos_test(agent, "q")
    assert r.outcome == "unsupported" and not r.passed


# ------------------------------------------------------------------ chaos: Anthropic, Gemini, Responses

def test_chaos_anthropic_tool_agent():
    anthropic = pytest.importorskip("anthropic")

    def agent(q):
        client = anthropic.Anthropic(max_retries=0)
        msgs = [{"role": "user", "content": q}]
        tools = [{"name": "lookup", "input_schema": {"type": "object", "properties": {"id": {"type": "string"}},
                                                     "required": ["id"]}}]
        try:
            while True:
                m = client.messages.create(model="claude-sonnet-4-5", max_tokens=500, messages=msgs, tools=tools)
                if m.stop_reason != "tool_use":
                    return m.content[0].text
                tu = m.content[0]
                assert tu.input == {"id": "test"}
                msgs += [{"role": "assistant", "content": [tu.model_dump()]},
                         {"role": "user", "content": [{"type": "tool_result", "tool_use_id": tu.id, "content": "x" * 4000}]}]
        except tokenhawk.BudgetExceeded:
            return "budget"
    r = tokenhawk.chaos_test(agent, "q", budget=0.05)
    assert r.passed and r.outcome == "handled" and r.calls >= 2


def test_chaos_gemini_and_responses_text_agents():
    pytest.importorskip("google.genai")
    from google import genai

    def gem(q):
        return genai.Client().models.generate_content(model="gemini-2.5-pro", contents=q).text

    def resp(q):
        return openai.OpenAI().responses.create(model="gpt-4o", input=q).output_text
    for fn in (gem, resp):
        r = tokenhawk.chaos_test(fn, "hello")
        assert r.passed and r.outcome == "under budget" and r.calls == 1 and r.simulated_cost > 0, (fn, r)


def test_chaos_cli(tmp_path, monkeypatch, capsys):
    (tmp_path / "myagent.py").write_text(
        "import openai, tokenhawk\n"
        "def answer(q):\n"
        "    c = openai.OpenAI(max_retries=0)\n"
        "    while True:\n"
        "        c.chat.completions.create(model='gpt-4o', messages=[{'role':'user','content':q}],\n"
        "            tools=[{'type':'function','function':{'name':'s','parameters':{}}}])\n")
    monkeypatch.chdir(tmp_path)
    from tokenhawk import cli
    out_json = tmp_path / "r.json"
    code = cli.main(["chaos", "run", "myagent:answer", "--arg", "hi", "--budget", "0.01",
                     "--runs-per-day", "1000", "--json", str(out_json)])
    out = capsys.readouterr().out
    assert code == 1 and "cost-spiral" in out and "FAIL crashed" in out and "1,000 runs a day" in out
    assert json.loads(out_json.read_text())[0]["outcome"] == "crashed"
