"""Lego 5 - capture: track() a response by hand, tag() calls by feature,
or patch() the OpenAI / Anthropic / Gemini SDKs (sync, async and streaming) so every call is tracked."""
from __future__ import annotations

import collections
import contextlib
import contextvars
import functools
import importlib
import warnings
from typing import Any, Iterator, Optional

from . import budget, chaos, guard, hooks, store
from .paths import warn_once
from .pricing import Usage, cost_usd
from .streams import TrackedAsyncStream, TrackedStream
from .usage import _get, from_response

_tag: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("tokenhawk_tag", default=None)
_customer: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("tokenhawk_customer", default=None)


@contextlib.contextmanager
def tag(name: Optional[str] = None, customer: Optional[str] = None) -> Iterator[None]:
    """Label every call inside the block by feature and/or by your end customer:

        with tokenhawk.tag("support-bot", customer="acme-corp"):
            client.chat.completions.create(...)
    """
    tokens = []
    if name is not None:
        tokens.append((_tag, _tag.set(name)))
    if customer is not None:
        tokens.append((_customer, _customer.set(str(customer))))
    try:
        yield
    finally:
        for var, tok in reversed(tokens):
            var.reset(tok)


_addons_loaded = False


def _load_addons() -> None:
    """Let an installed add-on (TokenHawk Pro) register its hooks. Runs once."""
    global _addons_loaded
    if _addons_loaded:
        return
    _addons_loaded = True
    try:
        addon = importlib.import_module("tokenhawk_pro")
        install = getattr(addon, "install", None)
        if install:
            install()
    except Exception:  # noqa: BLE001 - no add-on, or an unlicensed one: carry on
        pass


# Response ids recorded recently in this process. The same response can reach TokenHawk twice
# (patched SDK + a LangChain/LiteLLM callback, or patch() + a manual track()): count it once.
_seen: "collections.OrderedDict[str, None]" = collections.OrderedDict()
_SEEN_MAX = 4096


def _first_sight(response_id: Any) -> bool:
    if not isinstance(response_id, str) or not response_id:
        return True
    if response_id in _seen:
        return False
    _seen[response_id] = None
    if len(_seen) > _SEEN_MAX:
        _seen.popitem(last=False)
    return True


def _record(u: Usage, tag: Optional[str], customer: Optional[str], response_id: Any = None) -> Optional[Usage]:
    if not _first_sight(response_id):
        return None
    the_tag, the_customer = tag or _tag.get(), customer or _customer.get()
    try:
        cost = cost_usd(u)
    except Exception as e:  # noqa: BLE001 - count the tokens even when the price can't be worked out
        warn_once("cost", f"the cost of {u.model} couldn't be worked out ({e}); the call is counted without one")
        cost = None
    guard.charge(cost)
    if chaos.active():          # simulated call: count it against the run, keep it out of your history
        return u
    store.record(u, cost, the_tag, customer=the_customer)
    hooks.run_after({"usage": u, "cost": cost, "tag": the_tag, "customer": the_customer})
    budget.check_after_call()
    return u


def track(response: Any, model: Optional[str] = None, tag: Optional[str] = None,
          customer: Optional[str] = None) -> Optional[Usage]:
    """Record one response. Returns the Usage, or None if the response had no usage
    (or was already recorded). Never raises for tracking problems: your app must not fail because of TokenHawk."""
    try:
        _load_addons()
        u = from_response(response, model)
        if u is None:
            return None
        rid = _get(response, "id", default=None) or _get(response, "response_id", default=None)
        return _record(u, tag, customer, rid)
    except budget.BudgetExceeded:
        raise
    except Exception as e:  # noqa: BLE001 - tracking must never break the caller
        _lost(e)
        return None


def record_usage(provider: str, model: str, input_tokens: int = 0, output_tokens: int = 0,
                 cached_tokens: int = 0, cache_write_tokens: int = 0, tag: Optional[str] = None,
                 customer: Optional[str] = None, response_id: Optional[str] = None) -> Optional[Usage]:
    """Record token counts you already have (for integrations and gateways).
    input_tokens excludes cached_tokens and cache_write_tokens. A response_id that was
    already recorded in this process is skipped, so nothing is counted twice."""
    try:
        _load_addons()
        u = Usage(provider, model, int(input_tokens or 0), int(cached_tokens or 0),
                  int(cache_write_tokens or 0), int(output_tokens or 0))
        return _record(u, tag, customer, response_id)
    except budget.BudgetExceeded:
        raise
    except Exception as e:  # noqa: BLE001
        _lost(e)
        return None


def _lost(e: Exception) -> None:
    warn_once("lost", f"a call could not be recorded, so your spend may be too low ({type(e).__name__}: {e}). "
              "If usage.db is damaged, move it out of your .tokenhawk folder and a new one is started")


def check_budget() -> None:
    """Raise BudgetExceeded if a blocking budget (overall or for the current customer) is used up.
    The patched SDKs do this before every call; integrations call it themselves."""
    _load_addons()
    _before_call()


def _before_call(fingerprint: Optional[str] = None) -> None:
    if chaos.active():
        chaos.before_call()
    else:
        try:
            budget.check_before_call()
        except budget.BudgetExceeded:
            raise
        except Exception as e:  # noqa: BLE001 - a damaged file must not stop your AI calls
            warn_once("before", f"the budget could not be checked, so it isn't applied ({type(e).__name__}: {e})")
        hooks.run_before({"tag": _tag.get(), "customer": _customer.get()})
    guard.before_call(fingerprint)


class StreamUsageWarning(UserWarning):
    pass


_warned_no_stream_usage = False


def _stream_done(tag_name: Optional[str], customer: Optional[str] = None):
    def done(result: Any, model: Optional[str]) -> None:
        global _warned_no_stream_usage
        if result is None:
            if not _warned_no_stream_usage:
                _warned_no_stream_usage = True
                warnings.warn(
                    "TokenHawk: a stream ended without usage, so it was not counted. For OpenAI chat streams pass "
                    "stream_options={'include_usage': True}, or call tokenhawk.patch(stream_usage=True).",
                    StreamUsageWarning, stacklevel=2)
            return
        track(result, model=model, tag=tag_name, customer=customer)
    return done


# (module, class, method, is_async, always_streams)
_TARGETS = [
    ("openai.resources.chat.completions", "Completions", "create", False, False),
    ("openai.resources.chat.completions", "AsyncCompletions", "create", True, False),
    ("openai.resources.responses", "Responses", "create", False, False),
    ("openai.resources.responses", "AsyncResponses", "create", True, False),
    ("anthropic.resources.messages", "Messages", "create", False, False),
    ("anthropic.resources.messages", "AsyncMessages", "create", True, False),
    ("google.genai.models", "Models", "generate_content", False, False),
    ("google.genai.models", "Models", "generate_content_stream", False, True),
    ("google.genai.models", "AsyncModels", "generate_content", True, False),
    ("google.genai.models", "AsyncModels", "generate_content_stream", True, True),
]
_patched: list[tuple[type, str, Any]] = []


def _prepare(mod_name: str, kwargs: dict, stream_usage: bool) -> bool:
    """Return True if this call streams. Optionally ask OpenAI chat to send usage in the stream."""
    streaming = bool(kwargs.get("stream"))
    if streaming and stream_usage and mod_name.endswith("chat.completions") and "stream_options" not in kwargs:
        kwargs["stream_options"] = {"include_usage": True}
    return streaming


def _wrap(original, mod_name: str, is_async: bool, always_streams: bool, stream_usage: bool):
    if is_async:
        @functools.wraps(original)
        async def wrapper(self, *args, **kwargs):
            _before_call(guard.fingerprint(kwargs))
            streaming = always_streams or _prepare(mod_name, kwargs, stream_usage)
            if chaos.active():
                return chaos.fake(mod_name, kwargs, streaming)
            resp = await original(self, *args, **kwargs)
            if streaming:
                return TrackedAsyncStream(resp, kwargs.get("model"), _stream_done(_tag.get(), _customer.get()))
            track(resp, model=kwargs.get("model"))
            return resp
    else:
        @functools.wraps(original)
        def wrapper(self, *args, **kwargs):
            _before_call(guard.fingerprint(kwargs))
            streaming = always_streams or _prepare(mod_name, kwargs, stream_usage)
            if chaos.active():
                return chaos.fake(mod_name, kwargs, streaming)
            resp = original(self, *args, **kwargs)
            if streaming:
                return TrackedStream(resp, kwargs.get("model"), _stream_done(_tag.get(), _customer.get()))
            track(resp, model=kwargs.get("model"))
            return resp
    wrapper._tokenhawk = True
    return wrapper


def patch(stream_usage: bool = False) -> list[str]:
    """Wrap installed SDKs. Returns the methods patched. Safe to call twice.
    stream_usage=True adds stream_options={'include_usage': True} to OpenAI chat streams that
    don't set it; this adds one final chunk with empty `choices`, so check your loop handles it."""
    _load_addons()
    done = []
    for mod_name, cls_name, meth, is_async, always_streams in _TARGETS:
        try:
            cls = getattr(importlib.import_module(mod_name), cls_name)
            original = getattr(cls, meth)
        except (ImportError, AttributeError):
            continue
        name = f"{mod_name}.{cls_name}.{meth}"
        if not getattr(original, "_tokenhawk", False):
            setattr(cls, meth, _wrap(original, mod_name, is_async, always_streams, stream_usage))
            _patched.append((cls, meth, original))
        done.append(name)
    return done


def unpatch() -> None:
    while _patched:
        cls, meth, original = _patched.pop()
        setattr(cls, meth, original)
