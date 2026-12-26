"""Connect your own software to a QueueHawk queue.

    from queuehawk import QueueHawk
    qh = QueueHawk()                       # reads your key from QUEUEHAWK_KEY
    token = qh.add("k7m2p9xq", "Ravi")     # token["token"] is "A-03"

API reference: https://chetan864.github.io/queuehawk/api.html
"""
import hashlib
import hmac
import http.client
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

__version__ = "0.1.0"
__all__ = ["QueueHawk", "QueueHawkError", "read_message"]

API = "https://queuehawk-api.chetan-vs9202.workers.dev/v1"
_KEY = re.compile(r"qhk_[A-Za-z0-9_-]{43}")


class QueueHawkError(Exception):
    """The API said no, or couldn't be reached.

    `status` is the HTTP number: 400, 401, 403, 404, 409 or 429. It's 0 when there was no answer.
    """

    def __init__(self, message, status=0):
        super().__init__(message)
        self.status = status


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # A redirect could carry the key to another address, so none is followed.
    def redirect_request(self, *args, **kwargs):
        return None


class QueueHawk:
    """One place's queues. Every method returns plain dicts and lists, as the API sends them."""

    def __init__(self, key=None, *, url=API, timeout=15):
        key = (key or os.environ.get("QUEUEHAWK_KEY") or "").strip()
        if not key:
            raise QueueHawkError("No API key. Set QUEUEHAWK_KEY, or make a key on the staff page: https://chetan864.github.io/queuehawk/staff.html")
        if not _KEY.fullmatch(key):
            raise QueueHawkError("This doesn't look like a QueueHawk API key. It starts with qhk_ and has 47 characters.")
        parts = urllib.parse.urlsplit(url)
        if parts.scheme != "https" and not (parts.scheme == "http" and parts.hostname in ("localhost", "127.0.0.1", "::1")):
            raise QueueHawkError("The address must start with https://, so nobody can read your key on the way.")
        self.__key, self._url, self._timeout = key, url.rstrip("/"), timeout
        self._open = urllib.request.build_opener(_NoRedirect).open

    def __repr__(self):
        return "<QueueHawk key=hidden>"

    def __getstate__(self):
        raise TypeError("A QueueHawk client can't be saved or copied, because it holds your key.")

    def _call(self, method, path, body=None, query=None):
        query = {k: v for k, v in (query or {}).items() if v is not None}
        url = self._url + path + ("?" + urllib.parse.urlencode(query) if query else "")
        headers = {"Authorization": "Bearer " + self.__key, "Accept": "application/json", "User-Agent": "queuehawk-python/" + __version__}
        data = None
        if method == "POST":
            data = json.dumps({k: v for k, v in (body or {}).items() if v is not None}).encode()
            headers["Content-Type"] = "application/json"
        status, raw, why = 0, b"", None
        try:
            with self._open(urllib.request.Request(url, data, headers, method=method), timeout=self._timeout) as r:
                status, raw = r.status, r.read()
        except urllib.error.HTTPError as e:
            with e:
                status, raw = e.code, e.read()
        except (OSError, http.client.HTTPException) as e:
            why = getattr(e, "reason", None) or e
        if why is not None:
            hint = "" if method == "GET" else " It may still have gone through, so look at the queue before you try again."
            raise QueueHawkError(f"Couldn't reach QueueHawk: {why}.{hint}")
        try:
            answer = json.loads(raw)
        except ValueError:
            answer = None
        if status >= 300 or not isinstance(answer, dict):
            message = answer.get("error") if isinstance(answer, dict) else None
            raise QueueHawkError(str(message or f"QueueHawk sent an answer this package can't read (HTTP {status})."), status)
        return answer

    # ----- queues -----
    def queues(self):
        """Your queues, each with id, name, prefix, waiting and open."""
        return self._call("GET", "/queues")["queues"]

    def queue(self, queue):
        """Who is called, waiting and not found in one queue."""
        return self._call("GET", "/queues/" + _id(queue))

    def add(self, queue, name, phone=None):
        """Add a customer. Returns their token, with the link to show or send them."""
        return self._call("POST", f"/queues/{_id(queue)}/tokens", {"name": name, "phone": phone})

    def next(self, queue, counter=""):
        """Call the next person to a counter. Returns their token, or None if nobody is waiting."""
        return self._call("POST", f"/queues/{_id(queue)}/next", {"counter": counter})["called"]

    # ----- tokens. Each takes a token's id, or the token itself -----
    def token(self, token):
        """Read one token again."""
        return self._call("GET", "/tokens/" + _id(token))

    def call(self, token, counter=""):
        """Call this person now, in any order, such as when a food order is ready."""
        return self._call("POST", f"/tokens/{_id(token)}/call", {"counter": counter})

    def completed(self, token):
        """Mark them served."""
        return self._call("POST", f"/tokens/{_id(token)}/completed")

    def not_found(self, token):
        """They were called and didn't come."""
        return self._call("POST", f"/tokens/{_id(token)}/not-found")

    def back(self, token):
        """They're back: first in line again."""
        return self._call("POST", f"/tokens/{_id(token)}/back")

    def leave(self, token):
        """Take them out of the queue and delete their name."""
        return self._call("POST", f"/tokens/{_id(token)}/leave")

    # ----- appointments. A day is "2027-01-04" or a date, a time is "16:30" -----
    def times(self, queue, day=None):
        """Free appointment times on a day, or on the next free day."""
        return self._call("GET", f"/queues/{_id(queue)}/times", query={"day": day})

    def appointments(self, queue, day=None):
        """Appointments on a day, or today."""
        return self._call("GET", f"/queues/{_id(queue)}/appointments", query={"day": day})["appointments"]

    def book(self, queue, name, day, time, phone=None):
        """Book an appointment."""
        return self._call("POST", f"/queues/{_id(queue)}/appointments", {"name": name, "day": str(day), "time": time, "phone": phone})

    def cancel(self, appointment):
        """Cancel an appointment."""
        self._call("DELETE", "/appointments/" + _id(appointment))

    def report(self, days=None):
        """Counts and waiting times, up to 90 days. No names."""
        return self._call("GET", "/report", query={"days": days})


def _id(x):
    x = x.get("id") if isinstance(x, dict) else x
    if not isinstance(x, str) or not re.fullmatch(r"[a-z0-9]{8}|[a-f0-9]{24}", x):
        raise ValueError("Give the id, or the queue or token you got from QueueHawk.")
    return x


def read_message(secret, signature, body, max_age=300):
    """Check a message QueueHawk sent to your software, then return it as a dict.

    `signature` is the QueueHawk-Signature header and `body` is the raw bytes you received.
    Raises QueueHawkError if the message isn't from QueueHawk, was changed, or is older than `max_age` seconds.
    """
    if not secret:
        raise ValueError("Give the signing secret from the staff page.")
    if isinstance(body, str):
        body = body.encode()
    parts = dict(p.strip().split("=", 1) for p in (signature or "").split(",") if "=" in p)
    t, sent = parts.get("t", ""), parts.get("v1", "")
    want = hmac.new(secret.encode(), t.encode() + b"." + body, hashlib.sha256).hexdigest()
    if not re.fullmatch(r"[0-9]{1,12}", t) or not hmac.compare_digest(want.encode(), sent.encode()):
        raise QueueHawkError("This message isn't from QueueHawk, or it was changed on the way.")
    if abs(time.time() - int(t)) > max_age:
        raise QueueHawkError("This message is too old. Check that your computer's clock is right.")
    return json.loads(body)


def main():
    """`queuehawk` in a terminal: checks your key and lists your queues."""
    if len(sys.argv) > 1:                       # a key typed here would stay in the terminal's history
        print("queuehawk " + __version__ if sys.argv[1] in ("-V", "--version") else "Set QUEUEHAWK_KEY to your API key, then run: queuehawk\nIt checks the key and lists your queues.")
        return 0
    try:
        rows = QueueHawk().queues()
    except QueueHawkError as e:
        print(e, file=sys.stderr)
        return 1
    print("Your key works. Your queues:")
    for q in rows:
        # Control characters are dropped, so a name can't change what the terminal shows.
        name = "".join(c for c in str(q["name"]) if c.isprintable())
        print(f"  {q['id']}  {name}: {q['waiting']} waiting" + ("" if q["open"] else " (closed)"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
