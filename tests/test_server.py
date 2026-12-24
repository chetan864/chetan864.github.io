"""The private HTTP API: every call's own example works, and it stays shut to anyone without the token."""
import http.client
import json
import threading

import pytest
import tokenhawk
from tokenhawk import apihost, server

QUERY = {}
TOKEN = "test-token-that-is-long-enough"
SKIP = ()          # examples that name something only the owner's machine has


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENHAWK_HOME", str(tmp_path))
    routes = server.ROUTES
    httpd = apihost.make_server("tokenhawk", tokenhawk.__version__, routes, TOKEN, user_errors=(ValueError,))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    def call(method, path, body=None, token=TOKEN, raw=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", httpd.server_port, timeout=60)
        h = {"Authorization": "Bearer " + token, "Content-Type": "application/json", **(headers or {})}
        c.request(method, path, raw if raw is not None else json.dumps(body) if body is not None else None, h)
        r = c.getresponse()
        text = r.read().decode("utf-8")
        c.close()
        return r.status, json.loads(text)
    call.routes = routes
    yield call
    httpd.shutdown()
    httpd.server_close()


def test_every_example_works(api):
    for r in api.routes:
        if r.path in SKIP:
            continue
        status, data = api(r.method, r.path + QUERY.get(r.path, ""), r.example)
        assert status == 200, (r.path, data)
        assert "error" not in data


def test_nothing_works_without_the_token(api):
    for r in api.routes:
        for t in ("", "wrong", TOKEN + "x", TOKEN[:-1]):
            assert api(r.method, r.path, r.example, token=t)[0] == 401
    assert api("GET", "/health", token="")[1]["ok"] is True


def test_it_describes_itself(api):
    spec = api("GET", "/openapi.json", token="")[1]
    assert spec["info"]["version"] == tokenhawk.__version__
    assert {r.path for r in api.routes} <= set(spec["paths"])


def test_bad_requests_get_a_plain_answer(api):
    post = next(r.path for r in api.routes if r.method == "POST")
    assert api("POST", post, raw="{not json")[0] == 400
    assert api("POST", post, body=[1])[0] == 400
    assert api("POST", post, body={})[0] == 400
    assert api("POST", post, raw="a=1", headers={"Content-Type": "text/plain"})[0] == 415
    assert api("POST", post, raw="{}", headers={"Content-Length": str(apihost.MAX_BODY + 1)})[0] == 413
    assert api("GET", "/v1/nope")[0] == 404
    assert api("GET", post)[0] == 405


def test_the_network_needs_a_choice_and_a_real_secret(monkeypatch, capsys):
    import argparse
    p = argparse.ArgumentParser()
    apihost.add_arguments(p, 0)
    monkeypatch.delenv(apihost.TOKEN_ENV, raising=False)
    assert apihost.serve("x", "1", [], p.parse_args(["--host", "0.0.0.0"])) == 4
    assert apihost.serve("x", "1", [], p.parse_args(["--host", "0.0.0.0", "--allow-network"])) == 4
    monkeypatch.setenv(apihost.TOKEN_ENV, "short")
    assert apihost.serve("x", "1", [], p.parse_args([])) == 4

def test_costs_add_up_and_budgets_say_stop(api):
    from tokenhawk import budget
    call = server.CALL
    first = api("POST", "/v1/calls", call)[1]
    assert first["recorded"] and first["cost_usd"] > 0 and not first["stop_calls"]
    rep = api("GET", "/v1/report?period=all&by=customer")[1]
    assert rep["rows"][0]["customer"] == "acme" and rep["total_usd"] == pytest.approx(first["cost_usd"], abs=1e-6)
    budget.set_budget(daily=0.0000001, action="block")
    assert api("POST", "/v1/calls", call)[1]["stop_calls"] is True
    assert api("POST", "/v1/calls", {**call, "input_tokens": -5})[0] == 400
    assert api("GET", "/v1/report?by=password")[0] == 400
