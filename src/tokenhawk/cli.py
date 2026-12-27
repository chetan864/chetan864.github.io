"""Lego 6 - the `tokenhawk` command: report, budget, export, price check."""
from __future__ import annotations

import argparse
import csv
import sqlite3
import sys
import time
from datetime import datetime

from . import budget, paths, store
from . import feedback
from .pricing import find_price, load_prices


def _money(x: float) -> str:
    return f"${x:,.4f}" if x < 1 else f"${x:,.2f}"


def cmd_report(a) -> int:
    since = store.period_start(a.period)
    data = store.summary(since, a.by)
    if not data:
        print(f"No calls recorded ({a.period}).")
        return 0
    head = (a.by.upper(), "CALLS", "IN TOKENS", "OUT TOKENS", "COST")
    widths = [max(len(head[0]), *(len(str(r[0])) for r in data)), 7, 12, 12, 12]
    print("  ".join(h.ljust(w) if i == 0 else h.rjust(w) for i, (h, w) in enumerate(zip(head, widths))))
    total, unpriced = 0.0, 0
    for k, calls, tin, tout, cost, nop in data:
        total += cost
        unpriced += nop
        flag = "  *" if nop else ""
        print(f"{str(k).ljust(widths[0])}  {calls:>7}  {tin or 0:>12,}  {tout or 0:>12,}  {_money(cost):>12}{flag}")
    print(f"{'TOTAL'.ljust(widths[0])}  {'':>7}  {'':>12}  {'':>12}  {_money(total):>12}")
    if unpriced:
        print(f"\n* {unpriced} call(s) used a model with no price. Run `tokenhawk prices --check MODEL`"
              " or add it to ~/.tokenhawk/prices.json.")
    for period, spent, limit in budget.status():
        pct = spent / limit * 100 if limit else 0
        print(f"Budget {period}: {_money(spent)} of {_money(limit)} ({pct:.0f}%)")
    return 2 if budget.over() else 0


def cmd_budget(a) -> int:
    if a.daily is None and a.monthly is None and a.action is None:
        cfg = budget.get()
        print(cfg or "No budget set. Example: tokenhawk budget --daily 5 --monthly 50 --action block")
        for period, spent, limit in budget.status():
            print(f"{period}: {_money(spent)} of {_money(limit)}")
        return 0
    print(budget.set_budget(a.daily, a.monthly, a.action))
    return 0


def cmd_burn(a) -> int:
    from . import burn
    b = burn.basis()
    if b is None:
        print("No budget set, so there is no pace to measure. Example: tokenhawk budget --monthly 50")
        return 0
    alerts = burn.check(by=a.by)
    if not alerts:
        print(f"On pace: no burn-rate alert against your {b[0]} budget of {_money(b[1])}.")
        return 0
    for al in alerts:
        print(al.line())
    print("Suggestion only: nothing was blocked. To stop calls at the limit: tokenhawk budget --action block")
    return 2 if any(al.severity == "page" for al in alerts) else 3


def cmd_export(a) -> int:
    w = csv.writer(sys.stdout)
    w.writerow(["time", "provider", "model", "tag", "input_tokens", "cached_tokens",
                "cache_write_tokens", "output_tokens", "cost_usd", "customer"])
    # Excel runs a cell that starts like a formula, and a tag or customer name can come from anyone
    w.writerows([("'" + v if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r") else v) for v in r]
                for r in store.rows(store.period_start(a.period)))
    return 0


def cmd_retention(a) -> int:
    if a.off:
        budget.set_retention(None)
        print("Retention off: every recorded call is kept until you run tokenhawk purge.")
        return 0
    if a.days is not None:
        try:
            budget.set_retention(a.days)
        except ValueError as e:
            print(f"tokenhawk: {e}", file=sys.stderr)
            return 1
        n, _, _ = store.matching(time.time() - a.days * 86400)
        print(f"Retention set: calls older than {a.days:g} days are deleted as new calls are recorded.")
        if n:
            print(f"{n} call(s) are already older than that. Delete them now with: "
                  f"tokenhawk purge --older-than {a.days:g} --yes")
        return 0
    days = store.retention_days()
    print(f"Retention: {days:g} days." if days else
          "Retention off: every recorded call is kept. Set one with: tokenhawk retention --days 90")
    return 0


def cmd_purge(a) -> int:
    days = a.older_than
    if days is None and a.customer is None and not a.all:
        days = store.retention_days()
        if not days:
            print("Say what to delete: --older-than DAYS, --customer NAME, or --all "
                  "(or set a retention period first with tokenhawk retention --days N).", file=sys.stderr)
            return 1
    if days is not None and days < 0:
        print("tokenhawk: --older-than must be 0 or more days", file=sys.stderr)
        return 1
    before = None if days is None else time.time() - days * 86400
    n, first, last = store.matching(before, a.customer)
    what = []
    if days is not None:
        what.append(f"older than {days:g} days")
    if a.customer is not None:
        what.append(f"for customer {a.customer!r}")
    label = " ".join(what) or "(all of them)"
    if not n:
        print(f"Nothing to delete: no recorded calls {label}.")
        return 0
    span = ""
    if first is not None:
        fmt = lambda t: datetime.fromtimestamp(t).strftime("%Y-%m-%d")  # noqa: E731
        span = f", from {fmt(first)} to {fmt(last)}"
    if not a.yes:
        print(f"Would delete {n} recorded call(s) {label}{span}. Nothing was deleted. Add --yes to delete them.")
        return 0
    deleted = store.purge(before, a.customer)
    print(f"Deleted {deleted} recorded call(s) {label}{span}.")
    return 0


def cmd_prices(a) -> int:
    if a.check:
        p = find_price(a.check)
        print(p if p else f"No price for '{a.check}'. Add it to ~/.tokenhawk/prices.json under \"models\".")
        return 0 if p else 1
    for name, p in sorted(load_prices().items()):
        print(f"{name:28} in ${p['input']:>7.3f}  out ${p['output']:>7.2f}  per 1M")
    return 0


PRO_URL = "https://chetan864.github.io/#pricing"


def cmd_loop_guard(a) -> int:
    from . import guard
    if a.action is None and a.repeats is None and a.per_minute is None:
        cfg = guard.loop_guard_config()
        print(cfg or "Loop guard is off. Example: tokenhawk loop-guard --repeats 5 --per-minute 60 --action block")
        return 0
    print(guard.set_loop_guard(repeats=a.repeats if a.repeats is not None else 5, per_minute=a.per_minute,
                               window=a.window, action=a.action or "block"))
    return 0


def _load_target(spec: str):
    """module:function, or path/to/file.py:function."""
    import importlib
    import importlib.util
    import os
    if ":" not in spec or spec.endswith(":"):
        raise SystemExit("Give the agent as module:function or file.py:function, "
                         "for example  myapp.agent:answer  or  examples/support_bot.py:answer")
    mod, fn = spec.rsplit(":", 1) if spec.count(":") > 1 and spec[1] == ":" else spec.split(":", 1)
    try:
        if mod.endswith(".py"):
            path = os.path.abspath(mod)
            if not os.path.isfile(path):
                raise SystemExit(f"File not found: {mod}")
            sys.path.insert(0, os.path.dirname(path))
            sp = importlib.util.spec_from_file_location(os.path.splitext(os.path.basename(path))[0], path)
            obj = importlib.util.module_from_spec(sp)
            sp.loader.exec_module(obj)
        else:
            sys.path.insert(0, os.getcwd())
            obj = importlib.import_module(mod)
    except ModuleNotFoundError as e:
        hint = os.path.join(*mod.split(".")) + ".py"
        raise SystemExit(f"Could not import '{mod}' ({e}). Run this from your project folder, "
                         f"or give the file path instead:  tokenhawk chaos run {hint}:{fn}")
    for part in fn.split("."):
        if not hasattr(obj, part):
            raise SystemExit(f"'{mod}' has no function '{fn}'")
        obj = getattr(obj, part)
    return obj


def cmd_chaos(a) -> int:
    import json
    from . import chaos
    from .tracker import _load_addons
    _load_addons()
    if a.what == "list" or not a.target:
        for name, sc in sorted(chaos.SCENARIOS.items(), key=lambda kv: (kv[1].pro, kv[0])):
            print(f"{name:14} {sc.summary}")
        if len(chaos.SCENARIOS) == 1:
            print(f"\nTokenHawk Pro adds token-bomb, long-context, pricey-model and retry-storm: {PRO_URL}")
        if a.what == "run" and not a.target:
            print("\nUsage: tokenhawk chaos run myapp.agent:answer --arg \"a test question\" --budget 0.50")
            return 2
        return 0
    fn = _load_target(a.target)
    names = a.scenario or None
    results = chaos.chaos_suite(fn, *a.arg, scenarios=names, budget=a.budget, max_calls=a.max_calls,
                                runs_per_day=a.runs_per_day)
    print(f"TokenHawk cost chaos - agent: {a.target} - budget ${a.budget:.2f} per run - real API calls: 0\n")
    print(f"{'SCENARIO':14}  {'CALLS':>5}  {'SIM. COST':>9}  {'BLOCKED AT':>10}  RESULT")
    for r in results:
        mark = "PASS" if r.passed else "FAIL"
        blocked = f"call {r.blocked_at}" if r.blocked_at else "-"
        print(f"{r.scenario:14}  {r.attempts:>5}  {_money(r.simulated_cost):>9}  {blocked:>10}  {mark} {r.outcome}")
    for r in results:
        if r.hint or r.error:
            print(f"\n{r.scenario}: {r.hint or r.error}")
    worst = max((r.simulated_cost for r in results), default=0)
    if a.runs_per_day:
        print(f"\nAt {a.runs_per_day:,} runs a day, worst case ${worst * a.runs_per_day:,.2f} a day"
              f" (${worst:.2f} per run).")
    failed = sum(not r.passed for r in results)
    if a.json:
        with open(a.json, "w") as f:
            json.dump([r.to_dict() for r in results], f, indent=2)
    print(f"\nResult: {len(results) - failed} passed, {failed} failed" + (f" - report saved to {a.json}" if a.json else ""))
    return 1 if failed else 0


def cmd_pro_missing(a) -> int:
    print("The dashboard is part of TokenHawk Pro, a paid add-on.\n"
          f"Get it at {PRO_URL}, then: pip install tokenhawk_pro-*.whl && tokenhawk activate YOUR-KEY",
          file=sys.stderr)
    return 3


def _main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="tokenhawk", description="See what your LLM API calls cost. Local only.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    periods = ["today", "week", "month", "all"]

    r = sub.add_parser("report", help="spend by model, tag, customer, provider or day")
    r.add_argument("period", nargs="?", default="today", choices=periods)
    r.add_argument("--by", default="model", choices=["model", "tag", "provider", "day", "customer"])
    r.set_defaults(fn=cmd_report)

    b = sub.add_parser("budget", help="show or set daily/monthly limits")
    b.add_argument("--daily", type=float)
    b.add_argument("--monthly", type=float)
    b.add_argument("--action", choices=["warn", "block"])
    b.set_defaults(fn=cmd_budget)

    bn = sub.add_parser("burn", help="early warning: is spend on course to blow the budget? (Google SRE burn-rate alerts)")
    bn.add_argument("--by", default="tag", choices=["tag", "customer", "model", "provider"],
                    help="who to name as the biggest spenders (default tag)")
    bn.set_defaults(fn=cmd_burn)

    e = sub.add_parser("export", help="CSV of every call to stdout")
    e.add_argument("period", nargs="?", default="month", choices=periods)
    e.set_defaults(fn=cmd_export)

    rt = sub.add_parser("retention", help="show or set how long recorded calls are kept (default: forever)")
    rt.add_argument("--days", type=float, help="keep calls for this many days, then delete them")
    rt.add_argument("--off", action="store_true", help="keep every call (the default)")
    rt.set_defaults(fn=cmd_retention)

    pg = sub.add_parser("purge", help="delete recorded calls (shows what it would delete unless you add --yes)")
    pg.add_argument("--older-than", type=float, metavar="DAYS", help="calls older than this many days")
    pg.add_argument("--customer", help="only this customer's calls (for a deletion request)")
    pg.add_argument("--all", action="store_true", help="every recorded call")
    pg.add_argument("--yes", action="store_true", help="really delete (without it, nothing is deleted)")
    pg.set_defaults(fn=cmd_purge)

    from .server import setup as api_setup
    api_setup(sub)

    p = sub.add_parser("prices", help="list prices, or --check a model name")
    p.add_argument("--check")
    p.set_defaults(fn=cmd_prices)

    lg = sub.add_parser("loop-guard", help="stop retry loops and runaway agents")
    lg.add_argument("--repeats", type=int, help="block when the same request repeats this many times (default 5)")
    lg.add_argument("--window", type=int, default=60, help="seconds for --repeats (default 60)")
    lg.add_argument("--per-minute", type=int, help="block above this many calls per minute")
    lg.add_argument("--action", choices=["block", "warn", "off"])
    lg.set_defaults(fn=cmd_loop_guard)

    c = sub.add_parser("chaos", help="cost chaos tests: prove your agent survives a cost blow-up ($0, no API calls)")
    c.add_argument("what", choices=["run", "list"])
    c.add_argument("target", nargs="?", help="your agent as module:function, e.g. myapp.agent:answer")
    c.add_argument("--arg", action="append", default=[], help="argument passed to the function (repeatable)")
    c.add_argument("--scenario", action="append", help="run only this scenario (repeatable)")
    c.add_argument("--budget", type=float, default=0.50, help="run budget in USD (default 0.50)")
    c.add_argument("--max-calls", type=int, default=50, help="safety stop (default 50)")
    c.add_argument("--runs-per-day", type=int, help="estimate the daily worst case")
    c.add_argument("--json", help="also save the results to this JSON file")
    c.set_defaults(fn=cmd_chaos)

    try:  # paid add-on, installed separately
        import tokenhawk_pro
        tokenhawk_pro.register(sub)
    except ImportError:
        for name in ("dashboard", "activate"):
            stub = sub.add_parser(name, help="[TokenHawk Pro] " + ("local dashboard" if name == "dashboard"
                                                                   else "activate a Pro license key"))
            stub.add_argument("rest", nargs="*", help=argparse.SUPPRESS)
            stub.add_argument("--out", help=argparse.SUPPRESS)
            stub.add_argument("--no-open", action="store_true", help=argparse.SUPPRESS)
            stub.set_defaults(fn=cmd_pro_missing)

    a = ap.parse_args(argv)
    try:
        return a.fn(a)
    except sqlite3.DatabaseError as e:
        print(f"tokenhawk: {paths.home() / 'usage.db'} can't be read ({e}). Move it away and a new one is started", file=sys.stderr)
    except (OSError, ValueError) as e:
        print(f"tokenhawk: {e}", file=sys.stderr)
    return 1


def main(argv=None):
    code = _main(argv)
    feedback.after_run(argv, code)   # one feedback line for a person at a terminal; sends nothing
    return code


if __name__ == "__main__":
    sys.exit(main())
