import os
import sys
import warnings
from pathlib import Path


def home() -> Path:
    """Where tokenhawk keeps its files. Everything stays on this machine."""
    p = Path(os.environ.get("TOKENHAWK_HOME", Path.home() / ".tokenhawk"))
    p.mkdir(parents=True, exist_ok=True)
    return p


_said: set = set()


def warn_once(key: str, msg: str) -> None:
    """Say it once per process. Never raises, even where warnings are turned into errors: your app must go on."""
    if key in _said:
        return
    _said.add(key)
    try:
        warnings.warn("tokenhawk: " + msg, UserWarning, stacklevel=3)
    except UserWarning:
        print("tokenhawk: " + msg, file=sys.stderr)
