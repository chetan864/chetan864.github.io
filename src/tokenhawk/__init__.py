"""tokenhawk - see what your LLM API calls cost, locally. No account, no server, no prompt text stored.

    import tokenhawk
    tokenhawk.patch()                      # track every OpenAI / Anthropic / Gemini call
    with tokenhawk.tag("support-bot"):     # optional: cost per feature
        client.chat.completions.create(...)

Then run `tokenhawk report` in a terminal.
"""
from .budget import BudgetExceeded, BudgetWarning, set_budget
from .pricing import Usage, cost_usd, find_price
from .tracker import check_budget, patch, record_usage, tag, track, unpatch
from .guard import LoopDetected, RunBudgetExceeded, RunawayStopped, run_budget, set_loop_guard
from .chaos import ChaosResult, chaos_suite, chaos_test
from . import hooks


def spend(period: str = "month", customer=None) -> float:
    """Total cost in USD for "today", "week", "month" or "all", optionally for one customer:
    tokenhawk.spend("month", customer="acme-corp")"""
    from . import store
    return store.spent(store.period_start(period), customer=customer)

__version__ = "0.4.1"
__all__ = ["patch", "unpatch", "track", "record_usage", "check_budget", "tag", "spend", "hooks", "set_budget", "cost_usd", "find_price",
           "Usage", "BudgetExceeded", "BudgetWarning", "run_budget", "set_loop_guard", "RunBudgetExceeded",
           "LoopDetected", "RunawayStopped", "chaos_test", "chaos_suite", "ChaosResult"]
