"""Lego 6 - the `tokenhawk` command: report, budget, export, price check."""
from __future__ import annotations

import argparse
import csv
import sys

from . import budget, store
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


def cmd_export(a) -> int:
    w = csv.writer(sys.stdout)
    w.writerow(["time", "provider", "model", "tag", "input_tokens", "cached_tokens",
                "cache_write_tokens", "output_tokens", "cost_usd", "customer"])
    w.writerows(store.rows(store.period_start(a.period)))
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


def cmd_pro_missing(a) -> int:
    print("The dashboard is part of TokenHawk Pro, a paid add-on.\n"
          f"Get it at {PRO_URL}, then: pip install tokenhawk_pro-*.whl && tokenhawk activate YOUR-KEY",
          file=sys.stderr)
    return 3


def main(argv=None) -> int:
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

    e = sub.add_parser("export", help="CSV of every call to stdout")
    e.add_argument("period", nargs="?", default="month", choices=periods)
    e.set_defaults(fn=cmd_export)

    p = sub.add_parser("prices", help="list prices, or --check a model name")
    p.add_argument("--check")
    p.set_defaults(fn=cmd_prices)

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
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
