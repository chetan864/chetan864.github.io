"""The package against the real QueueHawk server code, run on this computer with made-up places. Needs Node 22+."""
import json, shutil, subprocess, urllib.request
from pathlib import Path

import pytest

from queuehawk import QueueHawk, QueueHawkError

HERE = Path(__file__).parent
pytestmark = pytest.mark.skipif(not shutil.which("node") or not (HERE / "../../queuehawk-server/worker.js").exists(), reason="needs Node and the server code")


@pytest.fixture
def place():
    p = subprocess.Popen(["node", str(HERE / "server.mjs")], stdout=subprocess.PIPE)
    info = json.loads(p.stdout.readline())
    info["base"] = f"http://127.0.0.1:{info['port']}"
    info["qh"] = QueueHawk(info["key"], url=info["base"] + "/v1")
    yield info
    p.kill()
    p.wait()
    p.stdout.close()


def said(status, do, *a, **k):
    with pytest.raises(QueueHawkError) as e:
        do(*a, **k)
    assert e.value.status == status, e.value
    return str(e.value)


def test_a_morning_at_the_clinic(place):
    qh, q = place["qh"], place["queue"]
    assert [x["id"] for x in qh.queues()] == [q]
    assert qh.next(q, "Room 2") is None
    ravi, meena, john = qh.add(q, "Ravi"), qh.add(q, "मीना"), qh.add(q, "John")
    assert ravi["token"] == "A-01" and ravi["link"].endswith(ravi["id"]) and qh.token(meena)["name"] == "मीना"
    assert qh.queues()[0]["waiting"] == 3
    called = qh.next(q, "Room 2")
    assert (called["name"], called["status"], called["counter"]) == ("Ravi", "called", "Room 2")
    assert "A-01" in said(409, qh.next, q, "Room 2")
    assert qh.completed(called)["status"] == "completed"
    assert qh.next(q, "Room 2")["id"] == meena["id"] and qh.not_found(meena)["status"] == "not_found"
    assert [t["id"] for t in qh.queue(q)["not_found"]] == [meena["id"]]
    assert qh.back(meena)["status"] == "waiting"
    assert qh.call(john, "Hatch")["counter"] == "Hatch"
    assert qh.leave(meena)["name"] == ""
    said(409, qh.completed, meena)
    assert qh.report(7)["total"]["tokens"] == 3


def test_refusals(place):
    qh, q = place["qh"], place["queue"]
    said(400, qh.add, q, "")
    said(404, qh.queue, "zzzzzzzz")
    said(404, qh.token, "0" * 24)
    said(404, qh.cancel, "0" * 24)
    said(401, QueueHawk("qhk_" + "x" * 43, url=place["base"] + "/v1").queues)
    urllib.request.urlopen(place["base"] + "/free").read()
    assert "Pro" in said(403, qh.queues)


def test_appointments(place):
    qh, q = place["qh"], place["queue"]
    req = urllib.request.Request(f"{place['base']}/q/{q}", method="PATCH", headers={"Authorization": "Bearer " + place["tok"], "Content-Type": "application/json"},
                                 data=json.dumps({"book": {"on": True, "days": [0, 1, 2, 3, 4, 5, 6], "from": 600, "to": 1020, "step": 30, "per": 1}}).encode())
    urllib.request.urlopen(req).read()
    free = qh.times(q)
    day, time = free["day"], free["times"][0]["time"]
    b = qh.book(q, "Meena", day, time)
    said(409, qh.book, q, "Ravi", day, time)
    assert [x["id"] for x in qh.appointments(q, day)] == [b["id"]]
    qh.cancel(b)
    assert qh.appointments(q, day) == []


def test_too_many_calls(place):
    for _ in range(60):
        place["qh"].queues()
    said(429, place["qh"].queues)
