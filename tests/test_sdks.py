"""End-to-end checks against the real SDKs, with a fake HTTP server. Skipped if an SDK is not installed."""
import asyncio
import json

import pytest

import tokenhawk
from tokenhawk import store, tracker

httpx = pytest.importorskip("httpx")


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENHAWK_HOME", str(tmp_path))
    tokenhawk.patch()
    yield
    tracker.unpatch()


def sse(events, named=False):
    out = ""
    for e in events:
        if named:
            out += f"event: {e['type']}\n"
        out += f"data: {json.dumps(e)}\n\n"
    return out


OPENAI_CHAT_STREAM = sse([
    {"id": "c", "object": "chat.completion.chunk", "created": 0, "model": "gpt-4o",
     "choices": [{"index": 0, "delta": {"content": "hi"}, "finish_reason": None}]},
    {"id": "c", "object": "chat.completion.chunk", "created": 0, "model": "gpt-4o", "choices": [],
     "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1100}},
]) + "data: [DONE]\n\n"

OPENAI_RESPONSES_STREAM = sse([
    {"type": "response.created", "sequence_number": 0,
     "response": {"id": "r", "object": "response", "created_at": 0, "model": "gpt-5.4", "output": [], "status": "in_progress"}},
    {"type": "response.completed", "sequence_number": 1,
     "response": {"id": "r", "object": "response", "created_at": 0, "model": "gpt-5.4", "output": [], "status": "completed",
                  "usage": {"input_tokens": 2000, "output_tokens": 200, "total_tokens": 2200,
                            "input_tokens_details": {"cached_tokens": 1000},
                            "output_tokens_details": {"reasoning_tokens": 50}}}},
], named=True)

ANTHROPIC_STREAM = sse([
    {"type": "message_start", "message": {"id": "m", "type": "message", "role": "assistant",
     "model": "claude-sonnet-4-5-20250929", "content": [], "stop_reason": None, "stop_sequence": None,
     "usage": {"input_tokens": 50, "output_tokens": 1, "cache_read_input_tokens": 2000, "cache_creation_input_tokens": 0}}},
    {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
    {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "hi"}},
    {"type": "content_block_stop", "index": 0},
    {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 400}},
    {"type": "message_stop"},
], named=True)

GEMINI_STREAM = sse([
    {"candidates": [{"content": {"role": "model", "parts": [{"text": "h"}]}}], "modelVersion": "gemini-2.5-flash",
     "usageMetadata": {"promptTokenCount": 900, "candidatesTokenCount": 10, "totalTokenCount": 910}},
    {"candidates": [{"content": {"role": "model", "parts": [{"text": "i"}]}, "finishReason": "STOP"}],
     "modelVersion": "gemini-2.5-flash",
     "usageMetadata": {"promptTokenCount": 900, "candidatesTokenCount": 100, "thoughtsTokenCount": 40, "totalTokenCount": 1040}},
])


def respond(request):
    path = request.url.path
    sse_headers = {"content-type": "text/event-stream"}
    body = json.loads(request.content or b"{}")
    if path.endswith("/chat/completions"):
        return httpx.Response(200, text=OPENAI_CHAT_STREAM, headers=sse_headers)
    if path.endswith("/responses"):
        return httpx.Response(200, text=OPENAI_RESPONSES_STREAM, headers=sse_headers)
    if path.endswith("/messages"):
        if body.get("stream"):
            return ANTHROPIC_STREAM
        return {"id": "m", "type": "message", "role": "assistant", "model": "claude-haiku-4-5",
                "content": [{"type": "text", "text": "hi"}], "stop_reason": "end_turn", "stop_sequence": None,
                "usage": {"input_tokens": 1000, "output_tokens": 100}}
    if "streamGenerateContent" in path:
        return httpx.Response(200, text=GEMINI_STREAM, headers=sse_headers)
    raise AssertionError(f"unexpected path {path}")


def costs_by_model():
    return {row[0]: round(row[4], 8) for row in store.summary(0, "model")}


def test_openai_streams():
    openai = pytest.importorskip("openai")
    client = openai.OpenAI(api_key="k", http_client=httpx.Client(transport=httpx.MockTransport(respond)))
    with tokenhawk.tag("chat"):
        stream = client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": "hi"}],
                                                stream=True, stream_options={"include_usage": True})
    text = "".join(c.choices[0].delta.content or "" for c in stream if c.choices)
    assert text == "hi"
    for _ in client.responses.create(model="gpt-5.4", input="hi", stream=True):
        pass
    got = costs_by_model()
    assert got["gpt-4o"] == pytest.approx((1000 * 2.5 + 100 * 10) / 1e6)
    assert got["gpt-5.4"] == pytest.approx((1000 * 2.5 + 1000 * 0.25 + 200 * 15) / 1e6)
    assert {r[0] for r in store.summary(0, "tag")} == {"chat", "-"}


def _anthropic_client(async_=False):
    anthropic = pytest.importorskip("anthropic")
    hx = pytest.importorskip("httpx2") if anthropic.__version__ >= "2" else httpx

    def handler(req):
        out = respond(req)
        if isinstance(out, str):
            return hx.Response(200, text=out, headers={"content-type": "text/event-stream"})
        return hx.Response(200, json=out)

    if async_:
        async def ahandler(req):
            await req.aread()
            return handler(req)
        return anthropic.AsyncAnthropic(api_key="k", http_client=hx.AsyncClient(transport=hx.MockTransport(ahandler)))
    return anthropic.Anthropic(api_key="k", http_client=hx.Client(transport=hx.MockTransport(handler)))


def test_anthropic_stream_and_context_manager():
    client = _anthropic_client()
    msgs = [{"role": "user", "content": "hi"}]
    with client.messages.create(model="claude-sonnet-4-5-20250929", max_tokens=10, messages=msgs, stream=True) as s:
        kinds = [e.type for e in s]
    assert kinds[0] == "message_start" and kinds[-1] == "message_stop"
    assert costs_by_model()["claude-sonnet-4-5-20250929"] == pytest.approx((50 * 3 + 2000 * 0.3 + 400 * 15) / 1e6)


def test_anthropic_async():
    client = _anthropic_client(async_=True)
    msgs = [{"role": "user", "content": "hi"}]

    async def run():
        await client.messages.create(model="claude-haiku-4-5", max_tokens=10, messages=msgs)
        stream = await client.messages.create(model="claude-sonnet-4-5-20250929", max_tokens=10, messages=msgs,
                                              stream=True)
        async for _ in stream:
            pass

    asyncio.run(run())
    got = costs_by_model()
    assert got["claude-haiku-4-5"] == pytest.approx((1000 * 1 + 100 * 5) / 1e6)
    assert "claude-sonnet-4-5-20250929" in got


def test_gemini_stream_sync_and_async():
    genai = pytest.importorskip("google.genai")

    async def aresp(req):
        return respond(req)

    sync = genai.Client(api_key="k", http_options={"httpx_client": httpx.Client(transport=httpx.MockTransport(respond))})
    text = "".join(c.text for c in sync.models.generate_content_stream(model="gemini-2.5-flash", contents="hi"))
    assert text == "hi"

    aclient = genai.Client(api_key="k", http_options={
        "httpx_async_client": httpx.AsyncClient(transport=httpx.MockTransport(aresp))})

    async def run():
        async for _ in await aclient.aio.models.generate_content_stream(model="gemini-2.5-flash", contents="hi"):
            pass

    asyncio.run(run())
    rows = store.summary(0, "model")
    assert rows[0][0] == "gemini-2.5-flash" and rows[0][1] == 2       # two calls, each counted once
    assert rows[0][4] == pytest.approx(2 * (900 * 0.3 + 140 * 2.5) / 1e6)
