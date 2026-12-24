"""`tokenhawk api`: record calls and read costs from any language, over an HTTP API you run yourself."""
from __future__ import annotations

from . import __version__, budget, store
from .apihost import ApiError, Route, add_arguments, need, serve
from .pricing import Usage, cost_usd
from .tracker import record_usage

COUNTS = ("input_tokens", "output_tokens", "cached_tokens", "cache_write_tokens")


def _counts(body):
    out = {}
    for k in COUNTS:
        v = body.get(k, 0)
        if not isinstance(v, int) or isinstance(v, bool) or not 0 <= v <= 10**10:
            raise ApiError(400, "'%s' must be a whole number, 0 or more" % k)
        out[k] = v
    return out


def _text(body, name):
    v = body.get(name)
    if v is not None and (not isinstance(v, str) or len(v) > 200):
        raise ApiError(400, "'%s' must be text of at most 200 characters" % name)
    return v or None


def _price(body):
    n = _counts(body)
    u = Usage(body.get("provider") or "", need(body, "model", str, "the model's name"), n["input_tokens"], n["cached_tokens"],
              n["cache_write_tokens"], n["output_tokens"])
    return cost_usd(u)


def price(body, q):
    cost = _price(body)
    return {"model": body["model"], "cost_usd": cost, "priced": cost is not None}


def limits(body=None, q=None):
    over = {p for p, _, _ in budget.over()}
    blocking = budget.get().get("action") == "block"
    return {"budgets": [{"period": p, "spent_usd": s, "limit_usd": m, "over": p in over} for p, s, m in budget.status()],
            "over": bool(over), "stop_calls": bool(over) and blocking}


def record(body, q):
    provider = need(body, "provider", str, "for example openai, anthropic or google")
    cost = _price(body)
    try:
        saved = record_usage(provider, body["model"], tag=_text(body, "tag"), customer=_text(body, "customer"),
                             response_id=_text(body, "response_id"), **_counts(body)) is not None
    except budget.BudgetExceeded:       # recorded, and it used up a budget: limits() says so
        saved = True
    return dict(limits(), recorded=saved, cost_usd=cost, priced=cost is not None)


def report(body, q):
    period, by = q.get("period", "today"), q.get("by", "model")
    data = store.summary(store.period_start(period), by)
    return {"period": period, "by": by, "total_usd": round(sum(r[4] for r in data), 6),
            "rows": [{by: r[0], "calls": r[1], "input_tokens": r[2] or 0, "output_tokens": r[3] or 0,
                      "cost_usd": round(r[4], 6), "calls_without_a_price": r[5]} for r in data]}


CALL = {"provider": "openai", "model": "gpt-4o-mini", "input_tokens": 1200, "output_tokens": 300, "tag": "support-bot", "customer": "acme"}
ROUTES = [
    Route("POST", "/v1/calls", "Record one AI call you made. Send token counts only, never the prompt", record, CALL),
    Route("POST", "/v1/price", "What a call would cost. Records nothing", price, {k: CALL[k] for k in ("model", "input_tokens", "output_tokens")}),
    Route("GET", "/v1/report", "Cost by model, tag, customer, provider or day", report,
          query={"period": "today, week, month or all", "by": "model, tag, customer, provider or day"}),
    Route("GET", "/v1/budget", "Budgets, what is spent, and whether to stop calling", limits),
]


def setup(sub):
    p = sub.add_parser("api", help="run an HTTP API on this computer, so your own systems can use TokenHawk")
    add_arguments(p, 8701)
    p.set_defaults(fn=lambda a: serve("tokenhawk", __version__, ROUTES, a, (ValueError,)))
