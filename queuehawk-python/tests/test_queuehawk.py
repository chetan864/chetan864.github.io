import hashlib, hmac, json, pickle, threading, time
from datetime import date
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

import queuehawk
from queuehawk import QueueHawk, QueueHawkError, read_message

KEY = "qhk_" + "x" * 43                      # made up
Q, T = "k7m2p9xq", "5f0c2a9b7d1e4c3a8b6f0d21"


@pytest.fixture
def api():
    seen, answers = [], []

    class H(BaseHTTPRequestHandler):
        def go(self):
            n = int(self.headers.get("Content-Length") or 0)
            seen.append((self.command, self.path, dict(self.headers), json.loads(self.rfile.read(n)) if n else None))
            status, body, headers = answers.pop(0) if answers else (200, {"ok": True}, {})
            raw = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(status)
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        do_GET = do_POST = do_DELETE = go

        def log_message(self, *a):
            pass

    s = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    qh = QueueHawk(KEY, url=f"http://127.0.0.1:{s.server_port}/v1", timeout=3)
    yield qh, seen, answers
    s.shutdown()
    s.server_close()


@pytest.mark.parametrize("do, method, path, body", [
    (lambda q: q.queue(Q), "GET", f"/v1/queues/{Q}", None),
    (lambda q: q.add(Q, "Ravi"), "POST", f"/v1/queues/{Q}/tokens", {"name": "Ravi"}),
    (lambda q: q.add({"id": Q}, "रवि", "98"), "POST", f"/v1/queues/{Q}/tokens", {"name": "रवि", "phone": "98"}),
    (lambda q: q.token(T), "GET", f"/v1/tokens/{T}", None),
    (lambda q: q.call({"id": T}, "Hatch"), "POST", f"/v1/tokens/{T}/call", {"counter": "Hatch"}),
    (lambda q: q.completed(T), "POST", f"/v1/tokens/{T}/completed", {}),
    (lambda q: q.not_found(T), "POST", f"/v1/tokens/{T}/not-found", {}),
    (lambda q: q.back(T), "POST", f"/v1/tokens/{T}/back", {}),
    (lambda q: q.leave(T), "POST", f"/v1/tokens/{T}/leave", {}),
    (lambda q: q.times(Q), "GET", f"/v1/queues/{Q}/times", None),
    (lambda q: q.times(Q, date(2027, 1, 4)), "GET", f"/v1/queues/{Q}/times?day=2027-01-04", None),
    (lambda q: q.book(Q, "Meena", date(2027, 1, 4), "16:30"), "POST", f"/v1/queues/{Q}/appointments", {"name": "Meena", "day": "2027-01-04", "time": "16:30"}),
    (lambda q: q.cancel(T), "DELETE", f"/v1/appointments/{T}", None),
    (lambda q: q.report(30), "GET", "/v1/report?days=30", None),
])
def test_calls(api, do, method, path, body):
    qh, seen, _ = api
    do(qh)
    m, p, h, b = seen[0]
    assert (m, p, b) == (method, path, body)
    assert h["Authorization"] == "Bearer " + KEY and h["User-Agent"].startswith("queuehawk-python/") and "Origin" not in h


def test_unwraps_lists(api):
    qh, _, answers = api
    answers += [(200, {"queues": [1]}, {}), (200, {"called": None}, {}), (200, {"appointments": [2]}, {})]
    assert (qh.queues(), qh.next(Q), qh.appointments(Q)) == ([1], None, [2])


def test_errors(api):
    qh, seen, answers = api
    answers += [(409, {"error": "A-03 is still at Room 2."}, {}), (502, b"<html>", {}), (200, b"[]", {})]
    with pytest.raises(QueueHawkError, match="A-03 is still") as e:
        qh.next(Q)
    assert e.value.status == 409
    for status in (502, 200):
        with pytest.raises(QueueHawkError, match="can't read") as e:
            qh.add(Q, "Ravi")
        assert e.value.status == status
    assert len(seen) == 3                    # nothing is sent twice


def test_key_never_follows_a_redirect(api):
    qh, seen, answers = api
    answers.append((302, {}, {"Location": f"{qh._url}/elsewhere"}))
    with pytest.raises(QueueHawkError) as e:
        qh.queues()
    assert e.value.status == 302 and len(seen) == 1


def test_no_answer():
    qh = QueueHawk(KEY, url="http://127.0.0.1:9", timeout=1)
    with pytest.raises(QueueHawkError, match="may still have gone through") as e:
        qh.add(Q, "Ravi")
    assert e.value.status == 0 and KEY not in str(e.value)


def test_cut_off(api):
    qh, _, answers = api
    answers.append((200, b"{}", {"Content-Length": "500"}))       # says 500 bytes, sends 2
    with pytest.raises(QueueHawkError) as e:
        qh.queues()
    assert e.value.status == 0


def test_key_stays_hidden(monkeypatch):
    qh = QueueHawk(KEY)
    assert KEY not in repr(qh) + str(qh)
    with pytest.raises(TypeError):
        pickle.dumps(qh)
    monkeypatch.delenv("QUEUEHAWK_KEY", raising=False)
    for bad in (None, "", "hello", KEY + "\r\nX-Evil: 1", "sk-" + "s" * 44):
        with pytest.raises(QueueHawkError) as e:
            QueueHawk(bad)
        assert not bad or bad not in str(e.value)
    monkeypatch.setenv("QUEUEHAWK_KEY", KEY + "\n")
    QueueHawk()


@pytest.mark.parametrize("url", ["http://example.com/v1", "http://localhost.example.com", "ftp://localhost", "file:///etc/passwd"])
def test_only_https(url):
    with pytest.raises(QueueHawkError, match="https"):
        QueueHawk(KEY, url=url)


@pytest.mark.parametrize("bad", ["", None, "../report", "k7m2p9xq/next", "K7M2P9XQ", "k7m2p9xq\n", {}])
def test_bad_ids(api, bad):
    qh, seen, _ = api
    with pytest.raises(ValueError):
        qh.queue(bad)
    assert not seen


def sign(secret, body, t=None):
    t = str(int(time.time()) if t is None else t)
    return f"t={t},v1=" + hmac.new(secret.encode(), t.encode() + b"." + body, hashlib.sha256).hexdigest()


def test_messages():
    body = '{"event":"token.called","name":"रवि"}'.encode()
    assert read_message("s", sign("s", body), body)["event"] == "token.called"
    assert read_message("s", sign("s", body), body.decode())["name"] == "रवि"
    old = int(time.time()) - 400
    for sig, b in [(sign("other", body), body), (sign("s", body), body + b" "), (sign("s", body, old), body), ("", body), (None, body), ("t=,v1=", body), ("t=1,v1=é", body), ("rubbish", body)]:
        with pytest.raises(QueueHawkError):
            read_message("s", sig, b)
    with pytest.raises(ValueError):
        read_message("", sign("", body), body)


def test_command(monkeypatch, capsys):
    monkeypatch.setattr("sys.argv", ["queuehawk"])
    monkeypatch.delenv("QUEUEHAWK_KEY", raising=False)
    assert queuehawk.main() == 1 and "QUEUEHAWK_KEY" in capsys.readouterr().err
    monkeypatch.setenv("QUEUEHAWK_KEY", KEY)
    monkeypatch.setattr(QueueHawk, "queues", lambda self: [{"id": Q, "name": "Front\x1b[2J desk", "waiting": 2, "open": False}])
    assert queuehawk.main() == 0
    out = capsys.readouterr().out
    assert "2 waiting (closed)" in out and "\x1b" not in out and KEY not in out
