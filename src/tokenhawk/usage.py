"""Lego 2 - read token counts from any SDK response (object or dict).
Only counts are read; prompt and response text is never touched."""
from __future__ import annotations

from typing import Any, Optional

from .pricing import Usage


def _get(obj: Any, *path: str, default: Any = 0) -> Any:
    for key in path:
        if obj is None:
            return default
        obj = obj.get(key) if isinstance(obj, dict) else getattr(obj, key, None)
    return default if obj is None else obj


def from_response(resp: Any, model: Optional[str] = None) -> Optional[Usage]:
    """Return Usage for an OpenAI (chat or responses), Anthropic or Gemini response,
    or None if the response carries no usage (for example a stream)."""
    # Gemini: usage_metadata
    # Gemini: usage_metadata (SDK objects) or usageMetadata (raw REST JSON)
    meta = _get(resp, "usage_metadata", default=None)
    camel = meta is None and _get(resp, "usageMetadata", default=None) is not None
    if camel:
        meta = _get(resp, "usageMetadata")
    if meta is not None:
        k = (lambda a, b: b) if camel else (lambda a, b: a)
        prompt = int(_get(meta, k("prompt_token_count", "promptTokenCount")))
        cached = int(_get(meta, k("cached_content_token_count", "cachedContentTokenCount")))
        out = int(_get(meta, k("candidates_token_count", "candidatesTokenCount"))) + \
            int(_get(meta, k("thoughts_token_count", "thoughtsTokenCount")))
        name = (model or _get(resp, "model_version", default=None) or _get(resp, "modelVersion", default=None)
                or _get(resp, "model", default="unknown"))
        return Usage("google", name, prompt - cached, cached, 0, out)

    usage = _get(resp, "usage", default=None)
    if usage is None:
        return None
    name = model or _get(resp, "model", default="unknown")

    # Anthropic format: input_tokens excludes cache tokens. Decided by the field names, not the
    # model name, because Claude is also served in OpenAI format (OpenRouter, LiteLLM, proxies).
    is_chat = _get(usage, "prompt_tokens", default=None) is not None
    if _get(usage, "cache_read_input_tokens", default=None) is not None or \
       _get(usage, "cache_creation_input_tokens", default=None) is not None or \
       (str(name).startswith("claude") and not is_chat):
        return Usage(
            "anthropic", name,
            int(_get(usage, "input_tokens")),
            int(_get(usage, "cache_read_input_tokens")),
            int(_get(usage, "cache_creation_input_tokens")),
            int(_get(usage, "output_tokens")),
        )

    # OpenAI Chat Completions: prompt_tokens includes cached tokens
    if _get(usage, "prompt_tokens", default=None) is not None:
        prompt = int(_get(usage, "prompt_tokens"))
        cached = int(_get(usage, "prompt_tokens_details", "cached_tokens"))
        return Usage("openai", name, prompt - cached, cached, 0, int(_get(usage, "completion_tokens")))

    # OpenAI Responses API: input_tokens includes cached tokens
    if _get(usage, "input_tokens", default=None) is not None:
        prompt = int(_get(usage, "input_tokens"))
        cached = int(_get(usage, "input_tokens_details", "cached_tokens"))
        return Usage("openai", name, prompt - cached, cached, 0, int(_get(usage, "output_tokens")))

    return None
