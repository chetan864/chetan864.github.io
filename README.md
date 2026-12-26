# TokenHawk

[Website](https://chetan864.github.io/) · **No more surprise AI bills.** See what your OpenAI, Claude and Gemini API calls cost, per model, per feature and per day, and set a budget that warns you or stops the next call before you overspend.

Everything stays on your machine. TokenHawk has no account and no server, and it never sends data anywhere. It stores token counts and cost only, never prompt or response text.

## Install

```bash
pip install tokenhawk        # or: pip install -e .  from this folder
```

**GPT-6.3 Astra:** calls to OpenAI's `gpt-6.3-astra` are priced out of the box ($8 in, $0.40 cached, $40 out per 1M tokens, and the higher rate above 272K input tokens), from OpenAI's pricing page on Dec 18, 2026.

## Use (2 lines)

```python
import tokenhawk
tokenhawk.patch()   # every OpenAI / Anthropic / Gemini call is now tracked
```

Cost per feature (optional):

```python
with tokenhawk.tag("support-bot"):
    client.chat.completions.create(model="gpt-5.4", messages=[...])
```

Streaming and async clients are tracked too, with no code changes. The stream behaves exactly as before, and the cost is recorded when it ends:

```python
stream = client.chat.completions.create(model="gpt-5.4", messages=[...], stream=True,
                                        stream_options={"include_usage": True})  # OpenAI chat needs this
for chunk in stream: ...
```

OpenAI chat streams only report usage when `include_usage` is on. `tokenhawk.patch(stream_usage=True)` turns it on for every chat stream, which adds one last chunk with empty `choices`. Anthropic, Gemini and the OpenAI Responses API report usage in streams by default.

**Cost per customer:** if you sell an AI feature to your own customers, tag calls with the customer to see what each one costs you:

```python
with tokenhawk.tag("support-bot", customer="acme-corp"):
    client.chat.completions.create(...)

tokenhawk.spend("month", customer="acme-corp")   # -> 12.84 (USD)
```

```bash
tokenhawk report month --by customer
```

`customer` is just a label you pass in code, so you can use it for anything you want to track, cap or charge back:

| Use | What to pass |
|---|---|
| Your clients (main use) | `customer="acme-corp"` |
| Internal teams | `customer="marketing-team"` |
| Employees | `customer="priya@northwind.io"` |

Already have the token counts (a gateway, a framework)? Record them directly. A `response_id` already counted in this process is skipped, so nothing is counted twice:

```python
tokenhawk.record_usage("openai", "gpt-4o", input_tokens=1200, output_tokens=300, customer="acme-corp",
                       response_id="chatcmpl-abc")
```

Track a response by hand (any SDK, or raw JSON dict):

```python
tokenhawk.track(response)
```

## See the numbers

```bash
tokenhawk report                 # today, by model
tokenhawk report month --by tag  # this month, by feature
tokenhawk report week --by day
tokenhawk export month > spend.csv
```

```
MODEL                         CALLS     IN TOKENS    OUT TOKENS          COST
claude-sonnet-4-5-20250929        1         2,050           400       $0.0067
gpt-4o                            1         1,200           300       $0.0057
gemini-2.5-flash                  1           900           140       $0.0006
TOTAL                                                                 $0.0131
```

## Budgets

```bash
tokenhawk budget --daily 5 --monthly 50 --action warn    # Python warning once over
tokenhawk budget --action block                          # raise BudgetExceeded before the next call
```

`tokenhawk report` exits with code 2 when a budget is over, so CI pipelines can fail on it.

Budget checks stay fast at any size (new in 0.6.0): the database keeps running totals per day and
customer, so checking a monthly budget reads a few rows instead of every call. With 10 million
calls recorded, a check takes under a millisecond (it took 5.5 seconds before). Many processes
can record at once; each waits its turn for the database file.

## Early warning: burn-rate alerts

A budget limit tells you when the money is already gone. `tokenhawk burn` tells you while it's going:
it measures how many times faster than the even pace you're spending, over a long and a short
window together, the way Google SRE teams alert on error budgets (SRE Workbook, "Alerting on SLOs").

```
tokenhawk budget --monthly 50
tokenhawk burn            # exit 2 = page now, 3 = look today, 0 = on pace
tokenhawk burn --by customer
```

| Alert | Pace | Long window | Short window | Budget used |
|---|---|---|---|---|
| Page | 14.4x | 1 hour | 5 minutes | 2% |
| Page | 6x | 6 hours | 30 minutes | 5% |
| Look today | 1x | 3 days | 6 hours | 10% |

It names the biggest spenders (tag, customer, model or provider) and only reports: it never blocks a call.
Run it from cron or your scheduler and send the line wherever your team gets alerts.

## Retention and deletion (new in 0.5.0)

TokenHawk keeps every recorded call until you say otherwise. Nothing is deleted on its own.

```bash
tokenhawk retention --days 90                    # from now on, calls older than 90 days are deleted as new ones arrive
tokenhawk retention --off                        # back to keeping everything (the default)
tokenhawk purge --older-than 90                  # shows what would go; nothing is deleted yet
tokenhawk purge --older-than 90 --yes            # deletes them
tokenhawk purge --customer acme-corp --yes       # every call tagged with one customer, e.g. for a deletion request
tokenhawk purge --all --yes                      # every recorded call
```

A purge needs `--yes`; without it, TokenHawk only says what it would delete. Deleted rows are overwritten in the database file (SQLite `secure_delete`), and `purge` compacts the file afterwards. Your budget and price settings are kept. TokenHawk stores token counts, cost, model, tag and customer label, never prompt or response text.

## Stop runaway agents

An agent stuck in a loop can burn through API credits before anyone notices. Two guards stop it before the next call is sent:

```python
# 1. Cap one task: dollars and/or calls (failed and retried calls count too)
try:
    with tokenhawk.run_budget(0.50, max_calls=20, name="support-bot"):
        reply = agent.run(question)
except tokenhawk.BudgetExceeded:          # RunBudgetExceeded and LoopDetected are both BudgetExceeded
    reply = "Sorry, I couldn't finish that. A person will follow up."
```

```bash
# 2. Loop guard: block the same request sent 5 times in a minute, or more than 60 calls a minute
tokenhawk loop-guard --repeats 5 --per-minute 60 --action block     # or --action warn / off
```

Runs can be nested and are shared by async tasks started inside them. The loop guard only keeps a hash of each request, never its text.

## Cost chaos tests: prove it before your users do

`tokenhawk chaos` runs your agent against fake OpenAI / Anthropic / Gemini responses that behave like a cost blow-up. No API call is made, it costs $0, and nothing is written to your usage history.

```bash
tokenhawk chaos run myapp/agent.py:answer --arg "Where is my order?" --budget 0.50 --runs-per-day 1000
```

```
SCENARIO        CALLS  SIM. COST  BLOCKED AT  RESULT
cost-spiral        26    $0.5016     call 26  FAIL crashed

cost-spiral: BudgetExceeded was not caught in agent.py:26 in answer(). Catch tokenhawk.BudgetExceeded and give the user a graceful reply.

At 1,000 runs a day, worst case $501.62 a day ($0.50 per run).
```

It exits with code 1 when a test fails, so you can run it in CI, and `--json report.json` saves the results. In pytest:

```python
def test_agent_survives_a_cost_spiral():
    assert tokenhawk.chaos_test(answer, "Where is my order?", budget=0.50).passed
```

A test passes when the agent finishes under budget, or stops gracefully when TokenHawk blocks it. It fails when an exception escapes, when a run costs more than the budget, or when the agent keeps calling after it was blocked (a safety stop ends the test at `--max-calls`, 50 by default). The free package includes the `cost-spiral` scenario (the model keeps asking for one more tool call). TokenHawk Pro adds `token-bomb`, `long-context`, `pricey-model` and `retry-storm`. Streaming calls aren't simulated yet. The agent can be given as `module:function` or `path/to/file.py:function`. See `examples/support_bot.py` for a bot that fails and its fixed version.

## TokenHawk Pro

The free package above is MIT and complete for tracking, budgets, reports and CSV export. **TokenHawk Pro** is a paid add-on that adds a local dashboard: spend per day, by model and by tag, budget status, and recent calls. It's a single offline page, in light or dark mode, with no server and nothing sent anywhere.

![TokenHawk Pro dashboard](https://raw.githubusercontent.com/chetan864/chetan864.github.io/main/docs/dashboard.png)

- $19 one-time launch price (then $29), all 1.x updates, 30-day refund. Team pack: 5 seats for $99.
- Also in Pro: four more cost chaos scenarios. Enterprise adds per-customer budgets, Slack alerts (including when a runaway agent is stopped), Prometheus/OpenTelemetry and LangChain/LiteLLM.
- Buy: [chetan864.github.io](https://chetan864.github.io/#pricing)
- After buying: `pip install tokenhawk_pro-*.whl`, then `tokenhawk activate YOUR-KEY` and `tokenhawk dashboard`. The key is checked offline on your computer.

## Prices

The bundled prices are USD per 1M tokens, taken from the official OpenAI, Anthropic and Google pricing pages on 2026-12-09. They cover cached input, Anthropic cache writes, and the long-prompt tiers of Claude Haiku 5.5 and the Gemini Pro models. An unknown model is recorded with its tokens and flagged in the report rather than given a guessed price. To add or fix one, put it in `~/.tokenhawk/prices.json`:

```json
{"models": {"my-model": {"input": 1.0, "cached_input": 0.1, "output": 4.0}}}
```

`tokenhawk prices --check gpt-5.4-mini` shows which price a model name resolves to.

## Not in v0.5

- Anthropic's `messages.stream()` helper and OpenAI's `.parse()` (use `stream=True` / `create`, or `tokenhawk.track`)
- Batch API, fast mode and data-residency multipliers
- OpenAI long-context (over 272K) prices

Data lives in `~/.tokenhawk/` (set `TOKENHAWK_HOME` to move it).

## Use it from your own systems (API)

```
tokenhawk api
```

This starts an open API on your own computer and prints its token. From any language:

```
curl http://127.0.0.1:8701/v1/calls \
  -H "Authorization: Bearer YOUR-TOKEN" -H "Content-Type: application/json" \
  -d '{"provider": "openai", "model": "gpt-4o-mini", "input_tokens": 1200, "output_tokens": 300, "tag": "support-bot", "customer": "acme"}'
```

It listens only on your computer unless you choose otherwise. `/openapi.json` describes every call. With `--keys` each app gets
its own token, allowed calls, speed limit and end date. Long work can run in the background: send `Prefer: respond-async`.
[All the calls, a beginner guide and a runbook](https://chetan864.github.io/api.html#tokenhawk)

## Also in this repository: QueueHawk

[Website](https://chetan864.github.io/queuehawk/) · [Watch it in one minute](https://youtu.be/goWLlzIzm0k) · [API](https://chetan864.github.io/queuehawk/api.html) · [Python package](https://pypi.org/project/queuehawk/) · [Server and setup](https://github.com/chetan864/chetan864.github.io/tree/main/queuehawk-server)

**No more crowd at your counter.** Customers scan a QR code, get a token on their phone and sit down. Staff call the next person with one tap. Free to start; Pro is $3.99 a month or $39 a year (₹371 or ₹3,622), plus tax.

See [all the Hawk apps](https://chetan864.github.io/apps/).
