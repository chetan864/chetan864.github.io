"""Lego 5 - capture: track() a response by hand, tag() calls by feature,
or patch() the OpenAI / Anthropic / Gemini SDKs (sync, async and streaming) so every call is tracked."""
from __future__ import annotations

import contextlib
import contextvars
import functools
import importlib
import warnings
from typing import Any, Iterator, Optional

from . import budget, store
from .pricing import Usage, cost_usd
from .streams import TrackedAsyncStream, TrackedStream
from .usage import from_response

_tag: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("tokenhawk_tag", default=None)


@contextlib.contextmanager
def tag(name: str) -> Iterator[None]:
    """Label every call inside the block, e.g. with tokenhawk.tag("support-bot"): ..."""
    token = _tag.set(name)
    try:
        yield
    finally:
        _tag.reset(token)


def track(response: Any, model: Optional[str] = None, tag: Optional[str] = None) -> Optional[Usage]:
    """Record one response. Returns the Usage, or None if the response had no usage.
    Never raises for tracking problems: your app must not fail because of TokenHawk."""
    try:
        u = from_response(response, model)
        if u is None:
            return None
        store.record(u, cost_usd(u), tag or _tag.get())
        budget.check_after_call()
        return u
    except budget.BudgetExceeded:
        raise
    except Exception:  # noqa: BLE001 - tracking must never break the caller
        return None


class StreamUsageWarning(UserWarning):
    pass


_warned_no_stream_usage = False


def _stream_done(tag_name: Optional[str]):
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
        track(result, model=model, tag=tag_name)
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
            budget.check_before_call()
            streaming = always_streams or _prepare(mod_name, kwargs, stream_usage)
            resp = await original(self, *args, **kwargs)
            if streaming:
                return TrackedAsyncStream(resp, kwargs.get("model"), _stream_done(_tag.get()))
            track(resp, model=kwargs.get("model"))
            return resp
    else:
        @functools.wraps(original)
        def wrapper(self, *args, **kwargs):
            budget.check_before_call()
            streaming = always_streams or _prepare(mod_name, kwargs, stream_usage)
            resp = original(self, *args, **kwargs)
            if streaming:
                return TrackedStream(resp, kwargs.get("model"), _stream_done(_tag.get()))
            track(resp, model=kwargs.get("model"))
            return resp
    wrapper._tokenhawk = True
    return wrapper


def patch(stream_usage: bool = False) -> list[str]:
    """Wrap installed SDKs. Returns the methods patched. Safe to call twice.
    stream_usage=True adds stream_options={'include_usage': True} to OpenAI chat streams that
    don't set it; this adds one final chunk with empty `choices`, so check your loop handles it."""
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
