# TokenHawk

[Website](https://chetan864.github.io/) · **See what your OpenAI, Claude and Gemini API calls cost: per model, per feature, per day. Stop surprise bills with a budget that warns or blocks.**

Everything stays on your machine. TokenHawk has no account and no server, and it never sends data anywhere. It stores token counts and cost only, never prompt or response text.

## Install

```bash
pip install tokenhawk        # or: pip install -e .  from this folder
```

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

## TokenHawk Pro

The free package above is MIT and complete for tracking, budgets, reports and CSV export. **TokenHawk Pro** is a paid add-on that adds a local dashboard: spend per day, by model and by tag, budget status, and recent calls. It's a single offline page, in light or dark mode, with no server and nothing sent anywhere.

![TokenHawk Pro dashboard](https://raw.githubusercontent.com/chetan864/chetan864.github.io/main/docs/dashboard.png)

- $19 one-time launch price (then $29), all 1.x updates, 30-day refund. Team pack: 5 seats for $99.
- Buy: [chetan864.github.io](https://chetan864.github.io/#pricing)
- After buying: `pip install tokenhawk_pro-*.whl`, then `tokenhawk activate YOUR-KEY` and `tokenhawk dashboard`. The key is checked offline on your computer.

## Prices

The bundled prices are USD per 1M tokens, taken from the official OpenAI, Anthropic and Google pricing pages on 2026-12-09. They cover cached input, Anthropic cache writes, and the long-prompt tiers of Claude Haiku 5.5 and the Gemini Pro models. An unknown model is recorded with its tokens and flagged in the report rather than given a guessed price. To add or fix one, put it in `~/.tokenhawk/prices.json`:

```json
{"models": {"my-model": {"input": 1.0, "cached_input": 0.1, "output": 4.0}}}
```

`tokenhawk prices --check gpt-5.4-mini` shows which price a model name resolves to.

## Not in v0.2

- Anthropic's `messages.stream()` helper and OpenAI's `.parse()` (use `stream=True` / `create`, or `tokenhawk.track`)
- Batch API, fast mode and data-residency multipliers
- OpenAI long-context (over 272K) prices

Data lives in `~/.tokenhawk/` (set `TOKENHAWK_HOME` to move it).
