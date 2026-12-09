import os
from pathlib import Path


def home() -> Path:
    """Where tokenhawk keeps its files. Everything stays on this machine."""
    p = Path(os.environ.get("TOKENHAWK_HOME", Path.home() / ".tokenhawk"))
    p.mkdir(parents=True, exist_ok=True)
    return p
