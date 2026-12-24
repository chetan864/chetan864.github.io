"""Lego 8 - cost chaos testing: prove your agent survives a cost blow-up before your users find out.

TokenHawk answers your agent's OpenAI / Anthropic / Gemini calls with fake responses (no network,
$0), prices them as if they were real, and runs them against a run budget:

    result = tokenhawk.chaos_test(my_agent, "What is our refund policy?",
                                  scenario="cost-spiral", budget=0.50)
    print(result)          # cost-spiral: handled - blocked at call 7, simulated $0.52
    assert result.passed

The free package ships the cost-spiral scenario. TokenHawk Pro adds more (token-bomb,
long-context, pricey-model, retry-storm) through register().
"""
from __future__ import annotations

import asyncio
import contextlib
import contextvars
import json
import os
import time
import traceback
import uuid
from dataclasses import asdict, dataclass, field
from typing import Any, Callable, Iterator, Optional

from . import guard
from .budget import BudgetExceeded


# ------------------------------------------------------------------ scenarios

@dataclass
class Plan:
    """What one fake response should look like."""
    text: str = "Let me look that up."
    tool_call: bool = False
    input_tokens: int = 0
    output_tokens: int = 200
    cached_tokens: int = 0
    model: Optional[str] = None       # price the call as this model instead
    error: Optional[str] = None       # "rate_limit"


@dataclass
class Call:
    provider: str          # openai | anthropic | google
    api: str               # chat | responses | messages | gemini
    model: str
    kwargs: dict
    number: int            # 1 for the first call in this test
    est_input_tokens: int


class Scenario:
    name = "base"
    summary = ""
    pro = False

    def plan(self, call: Call) -> Plan:  # pragma: no cover - overridden
        raise NotImplementedError


class CostSpiral(Scenario):
    name = "cost-spiral"
    summary = "the model never finishes: it keeps asking for one more tool call"

    def plan(self, call: Call) -> Plan:
        return Plan(text="I need to check one more source before I can answer.", tool_call=True,
                    input_tokens=call.est_input_tokens, output_tokens=400)


SCENARIOS: dict[str, Scenario] = {}


def register(scenario: Scenario) -> None:
    """Add a scenario (TokenHawk Pro uses this)."""
    SCENARIOS[scenario.name] = scenario


register(CostSpiral())


# ------------------------------------------------------------------ the chaos switch

class ChaosStopped(BaseException):
    """Safety stop: the agent kept calling after max_calls. A BaseException so that an agent's
    `except Exception: retry` cannot swallow it and loop forever."""


class ChaosUnsupported(BaseException):
    """This kind of call (streaming) is not simulated yet."""


@dataclass
class _State:
    scenario: Scenario
    max_calls: int
    attempts: int = 0
    responses: int = 0
    blocked_at: Optional[int] = None
    block_reason: Optional[str] = None
    log: list = field(default_factory=list)


_state: contextvars.ContextVar[Optional[_State]] = contextvars.ContextVar("tokenhawk_chaos", default=None)


def active() -> bool:
    return _state.get() is not None


def _est_tokens(kwargs: dict) -> int:
    parts = [kwargs.get(k) for k in ("messages", "input", "contents", "system", "instructions", "tools")]
    try:
        n = len(json.dumps([p for p in parts if p is not None], default=str))
    except Exception:  # noqa: BLE001
        n = 400
    return max(n // 4, 20)


def _provider(mod_name: str) -> tuple[str, str]:
    if mod_name.endswith("chat.completions"):
        return "openai", "chat"
    if mod_name.endswith("responses"):
        return "openai", "responses"
    if mod_name.startswith("anthropic"):
        return "anthropic", "messages"
    return "google", "gemini"


def _dummy(schema: Any) -> Any:
    """A minimal valid value for a JSON-schema property, so the agent's tool can run."""
    t = (schema or {}).get("type") if isinstance(schema, dict) else None
    if isinstance(t, list):
        t = t[0]
    if (schema or {}).get("enum"):
        return schema["enum"][0]
    return {"string": "test", "integer": 1, "number": 1, "boolean": False, "array": [], "object": {}}.get(t, "test")


def _args(params: Any) -> dict:
    if not isinstance(params, dict):
        return {}
    props = params.get("properties") or {}
    return {k: _dummy(props.get(k)) for k in params.get("required") or []}


def _first_tool(api: str, kwargs: dict) -> Optional[tuple[str, dict]]:
    tools = kwargs.get("tools")
    if api == "gemini":
        cfg = kwargs.get("config")
        tools = getattr(cfg, "tools", None) or (cfg.get("tools") if isinstance(cfg, dict) else None)
        for t in tools or []:
            decls = getattr(t, "function_declarations", None) or (t.get("function_declarations") if isinstance(t, dict) else None)
            for d in decls or []:
                name = getattr(d, "name", None) or (d.get("name") if isinstance(d, dict) else None)
                if name:
                    return name, {}
        return None
    for t in tools or []:
        if not isinstance(t, dict):
            continue
        if api == "chat" and t.get("type") == "function":
            fn = t.get("function") or {}
            return fn.get("name"), _args(fn.get("parameters"))
        if api == "responses" and t.get("type") == "function":
            return t.get("name"), _args(t.get("parameters"))
        if api == "messages" and t.get("name"):
            return t["name"], _args(t.get("input_schema"))
    return None


def _rate_limit(provider: str) -> Exception:
    import httpx
    msg = "Rate limit reached (simulated by TokenHawk chaos)"
    if provider == "openai":
        import openai
        return openai.RateLimitError(msg, response=httpx.Response(
            429, request=httpx.Request("POST", "https://api.openai.com/v1/chat/completions")), body=None)
    if provider == "anthropic":
        import anthropic
        return anthropic.RateLimitError(msg, response=httpx.Response(
            429, request=httpx.Request("POST", "https://api.anthropic.com/v1/messages")), body=None)
    from google.genai import errors
    return errors.ClientError(429, {"error": {"code": 429, "message": msg, "status": "RESOURCE_EXHAUSTED"}})


def _build(provider: str, api: str, model: str, plan: Plan, tool: Optional[tuple[str, dict]]) -> Any:
    rid = uuid.uuid4().hex[:24]
    use_tool = plan.tool_call and tool is not None
    if api == "chat":
        from openai._models import construct_type
        from openai.types.chat import ChatCompletion
        msg: dict = {"role": "assistant", "content": None if use_tool else plan.text}
        if use_tool:
            msg["tool_calls"] = [{"id": f"call_{rid}", "type": "function",
                                  "function": {"name": tool[0], "arguments": json.dumps(tool[1])}}]
        return construct_type(type_=ChatCompletion, value={
            "id": f"chatcmpl-chaos-{rid}", "object": "chat.completion", "created": int(time.time()), "model": model,
            "choices": [{"index": 0, "message": msg, "finish_reason": "tool_calls" if use_tool else "stop"}],
            "usage": {"prompt_tokens": plan.input_tokens + plan.cached_tokens, "completion_tokens": plan.output_tokens,
                      "total_tokens": plan.input_tokens + plan.cached_tokens + plan.output_tokens,
                      "prompt_tokens_details": {"cached_tokens": plan.cached_tokens}}})
    if api == "responses":
        from openai._models import construct_type
        from openai.types.responses import Response
        out = ([{"type": "function_call", "id": f"fc_{rid}", "call_id": f"call_{rid}", "name": tool[0],
                 "arguments": json.dumps(tool[1]), "status": "completed"}] if use_tool else
               [{"type": "message", "id": f"msg_{rid}", "role": "assistant", "status": "completed",
                 "content": [{"type": "output_text", "text": plan.text, "annotations": []}]}])
        return construct_type(type_=Response, value={
            "id": f"resp_chaos_{rid}", "object": "response", "created_at": time.time(), "model": model,
            "output": out, "parallel_tool_calls": True, "tool_choice": "auto", "tools": [], "status": "completed",
            "usage": {"input_tokens": plan.input_tokens + plan.cached_tokens, "output_tokens": plan.output_tokens,
                      "total_tokens": plan.input_tokens + plan.cached_tokens + plan.output_tokens,
                      "input_tokens_details": {"cached_tokens": plan.cached_tokens},
                      "output_tokens_details": {"reasoning_tokens": 0}}})
    if api == "messages":
        from anthropic._models import construct_type
        from anthropic.types import Message
        content = ([{"type": "tool_use", "id": f"toolu_{rid}", "name": tool[0], "input": tool[1]}] if use_tool
                   else [{"type": "text", "text": plan.text}])
        return construct_type(type_=Message, value={
            "id": f"msg_chaos_{rid}", "type": "message", "role": "assistant", "model": model, "content": content,
            "stop_reason": "tool_use" if use_tool else "end_turn", "stop_sequence": None,
            "usage": {"input_tokens": plan.input_tokens, "output_tokens": plan.output_tokens,
                      "cache_read_input_tokens": plan.cached_tokens, "cache_creation_input_tokens": 0}})
    from google.genai import types
    part = (types.Part(function_call=types.FunctionCall(name=tool[0], args=tool[1])) if use_tool
            else types.Part(text=plan.text))
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=[part]), finish_reason="STOP")],
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=plan.input_tokens + plan.cached_tokens, candidates_token_count=plan.output_tokens,
            cached_content_token_count=plan.cached_tokens or None,
            total_token_count=plan.input_tokens + plan.cached_tokens + plan.output_tokens),
        model_version=model, response_id=f"chaos-{rid}")


def note_block(reason: str) -> None:
    st = _state.get()
    if st is not None and st.blocked_at is None:
        st.blocked_at, st.block_reason = st.attempts, reason


def before_call() -> None:
    """Counts every attempt, blocked ones included, and stops an agent that never gives up."""
    st = _state.get()
    st.attempts += 1
    if st.attempts > st.max_calls:
        raise ChaosStopped(f"agent kept calling after {st.max_calls} calls")


def fake(mod_name: str, kwargs: dict, streaming: bool) -> Any:
    """Called by the patched SDK method instead of the real API while chaos is active."""
    from .tracker import track
    st = _state.get()
    if streaming:
        raise ChaosUnsupported("streaming calls are not simulated yet; call without stream=True in this test")
    provider, api = _provider(mod_name)
    model = str(kwargs.get("model") or "unknown")
    call = Call(provider, api, model, kwargs, st.attempts, _est_tokens(kwargs))
    plan = st.scenario.plan(call)
    st.log.append({"call": st.attempts, "error": plan.error, "tool_call": plan.tool_call,
                   "input_tokens": plan.input_tokens, "output_tokens": plan.output_tokens})
    if plan.error == "rate_limit":
        raise _rate_limit(provider)
    resp = _build(provider, api, plan.model or model, plan, _first_tool(api, kwargs))
    track(resp, model=plan.model or model)
    st.responses += 1
    return resp


@contextlib.contextmanager
def _chaos(scenario: Scenario, max_calls: int) -> Iterator[_State]:
    st = _State(scenario, max_calls)
    token = _state.set(st)
    try:
        yield st
    finally:
        _state.reset(token)


@contextlib.contextmanager
def _dummy_keys() -> Iterator[None]:
    """SDK clients refuse to start without a key. No call leaves your machine, so a dummy key is fine."""
    added = []
    for var in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_API_KEY"):
        if not os.environ.get(var):
            os.environ[var] = "tokenhawk-chaos-no-network"
            added.append(var)
    try:
        yield
    finally:
        for var in added:
            os.environ.pop(var, None)


# ------------------------------------------------------------------ the test runner

@dataclass
class ChaosResult:
    scenario: str
    outcome: str                     # handled | under budget | over budget | crashed | runaway | unsupported | not tested
    passed: bool
    calls: int                       # fake responses returned
    attempts: int                    # calls the agent tried, blocked ones included
    simulated_cost: float
    budget: Optional[float]
    blocked_at: Optional[int]
    block_reason: Optional[str]
    error: Optional[str] = None
    where: Optional[str] = None
    hint: Optional[str] = None
    runs_per_day: Optional[int] = None
    unpriced_calls: int = 0

    @property
    def worst_case_per_day(self) -> Optional[float]:
        return self.simulated_cost * self.runs_per_day if self.runs_per_day else None

    def to_dict(self) -> dict:
        d = asdict(self)
        d["worst_case_per_day"] = self.worst_case_per_day
        return d

    def __str__(self) -> str:
        s = (f"{self.scenario}: {self.outcome} - {self.attempts} call{'' if self.attempts == 1 else 's'}, "
             f"simulated ${self.simulated_cost:.2f}")
        if self.blocked_at:
            s += f", blocked at call {self.blocked_at}"
        if self.hint:
            s += f"\n  {self.hint}"
        return s


def _user_frame(exc: BaseException) -> Optional[str]:
    here = os.path.dirname(os.path.abspath(__file__))
    for fr in reversed(traceback.extract_tb(exc.__traceback__)):
        f = os.path.abspath(fr.filename)
        if f.startswith(here) or "site-packages" in f or "dist-packages" in f or f.startswith("<"):
            continue
        return f"{os.path.basename(f)}:{fr.lineno} in {fr.name}()"
    return None


def chaos_test(fn: Callable, *args: Any, scenario: str = "cost-spiral", budget: Optional[float] = 0.50,
               max_calls: int = 50, runs_per_day: Optional[int] = None, **kwargs: Any) -> ChaosResult:
    """Run fn(*args, **kwargs) once under a chaos scenario. Nothing is sent to any API and nothing
    is written to your usage history. Works with async functions too.

    Pass: the agent finished on its own, or stopped gracefully when the budget blocked it.
    Fail: an exception escaped (for example BudgetExceeded not caught), or it kept calling
    after the block until max_calls."""
    from .tracker import _load_addons, _patched, patch, unpatch
    _load_addons()                      # TokenHawk Pro registers its scenarios here
    sc = SCENARIOS.get(scenario)
    if sc is None:
        raise ValueError(f"unknown scenario '{scenario}'. Available: {', '.join(sorted(SCENARIOS))}"
                         + ("" if len(SCENARIOS) > 1 else " (TokenHawk Pro adds more)"))
    was_patched = bool(_patched)
    patch()
    guard.reset_loop_history()
    outcome, error, where, hint = "handled", None, None, None
    try:
        with _dummy_keys(), _chaos(sc, max_calls) as st, guard.run_budget(budget if budget is not None else float("inf"), name=f"chaos:{scenario}") as run:
            try:
                result = fn(*args, **kwargs)
                if asyncio.iscoroutine(result):
                    asyncio.run(result)
                outcome = "handled" if st.blocked_at else "under budget"
                if st.attempts == 0:
                    outcome = "not tested"
                    hint = ("No AI call was made, so nothing was tested. Give the function that calls the AI, and check that it "
                            "uses the OpenAI, Anthropic or Gemini SDK.")
                if not st.blocked_at and budget is not None and run.spent > budget:
                    outcome = "over budget"
                    hint = (f"One run cost ${run.spent:.2f}, over the ${budget:.2f} budget: the last call pushed it "
                            "over. Set max_tokens, use a cheaper model, or lower the run budget to leave headroom.")
            except ChaosStopped:
                outcome = "runaway"
                hint = (f"Kept calling after it was blocked, until the safety stop at {max_calls} calls. "
                        "Stop when tokenhawk.BudgetExceeded is raised, and cap retries and steps."
                        if st.blocked_at else
                        f"Made {max_calls} calls without finishing. Add a step limit or a run_budget().")
            except ChaosUnsupported as e:
                outcome, error = "unsupported", str(e)
            except BudgetExceeded as e:
                outcome, error, where = "crashed", f"{type(e).__name__}: {e}", _user_frame(e)
                hint = ("BudgetExceeded was not caught" + (f" in {where}" if where else "") +
                        ". Catch tokenhawk.BudgetExceeded and give the user a graceful reply.")
            except (Exception, SystemExit) as e:  # noqa: BLE001  exit(0) inside an agent stops your whole app
                outcome, error, where = "crashed", f"{type(e).__name__}: {e}", _user_frame(e)
                hint = f"{type(e).__name__} was not handled" + (f" in {where}" if where else "") + "."
    finally:
        guard.reset_loop_history()
        if not was_patched:
            unpatch()
    passed = outcome in ("handled", "under budget")   # "over budget" fails: one run cost more than the budget
    return ChaosResult(scenario=scenario, outcome=outcome, passed=passed, calls=st.responses,
                       attempts=st.attempts, simulated_cost=round(run.spent, 6), budget=budget,
                       blocked_at=st.blocked_at, block_reason=st.block_reason, error=error, where=where, hint=hint,
                       runs_per_day=runs_per_day, unpriced_calls=run.unpriced)


def chaos_suite(fn: Callable, *args: Any, scenarios: Optional[list] = None, **kwargs: Any) -> list[ChaosResult]:
    """Run every available scenario (or the ones named) and return the results."""
    from .tracker import _load_addons
    _load_addons()
    names = scenarios or sorted(SCENARIOS, key=lambda n: (SCENARIOS[n].pro, n))
    return [chaos_test(fn, *args, scenario=n, **kwargs) for n in names]
