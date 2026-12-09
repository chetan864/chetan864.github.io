"""tokenhawk - see what your LLM API calls cost, locally. No account, no server, no prompt text stored.

    import tokenhawk
    tokenhawk.patch()                      # track every OpenAI / Anthropic / Gemini call
    with tokenhawk.tag("support-bot"):     # optional: cost per feature
        client.chat.completions.create(...)

Then run `tokenhawk report` in a terminal.
"""
from .budget import BudgetExceeded, BudgetWarning, set_budget
from .pricing import Usage, cost_usd, find_price
from .tracker import patch, tag, track, unpatch

__version__ = "0.2.0"
__all__ = ["patch", "unpatch", "track", "tag", "set_budget", "cost_usd", "find_price",
           "Usage", "BudgetExceeded", "BudgetWarning"]
