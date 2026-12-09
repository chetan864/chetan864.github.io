"""Lego 7 - streaming. Wraps a stream so it behaves exactly as before, reads usage
from the chunks as they pass, and records the cost once the stream ends or is closed."""
from __future__ import annotations

from typing import Any, Callable, Optional

from .usage import _get


class UsageCollector:
    """Collects usage from stream chunks of any supported SDK."""

    def __init__(self, model: Optional[str]):
        self.model = model
        self.final: Any = None             # a response-like object with usage
        self.anthropic: dict = {}          # usage built up from Anthropic events

    def observe(self, item: Any) -> None:
        try:
            self._observe(item)
        except Exception:  # noqa: BLE001 - never break the caller's stream
            pass

    def _observe(self, item: Any) -> None:
        kind = _get(item, "type", default=None)
        if _get(item, "usage_metadata", default=None) is not None:          # Gemini: last chunk has totals
            self.final = item
        elif kind == "message_start":                                         # Anthropic
            msg = _get(item, "message", default=None)
            self.model = self.model or _get(msg, "model", default=None)
            self._merge(_get(msg, "usage", default=None))
        elif kind == "message_delta":
            self._merge(_get(item, "usage", default=None))
        elif kind in ("response.completed", "response.incomplete", "response.failed"):  # OpenAI Responses
            resp = _get(item, "response", default=None)
            if _get(resp, "usage", default=None) is not None:
                self.final = resp
        elif _get(item, "usage", default=None) is not None:                 # OpenAI chat, include_usage
            self.final = {"model": _get(item, "model", default=self.model), "usage": _get(item, "usage")}

    def _merge(self, usage: Any) -> None:
        for key in ("input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"):
            v = _get(usage, key, default=None)
            if v is not None:
                self.anthropic[key] = max(int(v), self.anthropic.get(key, 0))  # counts are cumulative

    def result(self) -> Any:
        if self.anthropic:
            usage = {"cache_read_input_tokens": 0, "cache_creation_input_tokens": 0, **self.anthropic}
            return {"model": self.model or "unknown", "usage": usage}
        return self.final


class _Base:
    def __init__(self, stream: Any, model: Optional[str], on_done: Callable[[Any, Optional[str]], None]):
        self._stream = stream
        self._collector = UsageCollector(model)
        self._on_done = on_done
        self._done = False

    def _finish(self) -> None:
        if not self._done:
            self._done = True
            self._on_done(self._collector.result(), self._collector.model)

    def __getattr__(self, name: str) -> Any:   # close(), response, text_stream, ... pass straight through
        return getattr(self._stream, name)


class TrackedStream(_Base):
    def __iter__(self):
        try:
            for item in self._stream:
                self._collector.observe(item)
                yield item
        finally:
            self._finish()

    def __next__(self):
        try:
            item = next(self._stream)
        except StopIteration:
            self._finish()
            raise
        self._collector.observe(item)
        return item

    def __enter__(self):
        if hasattr(self._stream, "__enter__"):
            self._stream.__enter__()
        return self

    def __exit__(self, *exc):
        self._finish()
        if hasattr(self._stream, "__exit__"):
            return self._stream.__exit__(*exc)
        return False

    def close(self):
        self._finish()
        if hasattr(self._stream, "close"):
            self._stream.close()


class TrackedAsyncStream(_Base):
    async def __aiter__(self):
        try:
            async for item in self._stream:
                self._collector.observe(item)
                yield item
        finally:
            self._finish()

    async def __anext__(self):
        try:
            item = await self._stream.__anext__()
        except StopAsyncIteration:
            self._finish()
            raise
        self._collector.observe(item)
        return item

    async def __aenter__(self):
        if hasattr(self._stream, "__aenter__"):
            await self._stream.__aenter__()
        return self

    async def __aexit__(self, *exc):
        self._finish()
        if hasattr(self._stream, "__aexit__"):
            return await self._stream.__aexit__(*exc)
        return False

    async def close(self):
        self._finish()
        closer = getattr(self._stream, "close", None) or getattr(self._stream, "aclose", None)
        if closer is not None:
            res = closer()
            if hasattr(res, "__await__"):
                await res
