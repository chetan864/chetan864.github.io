# QueueHawk for Python

**Stop typing the same name twice.** When your billing or booking software registers a customer, it also puts them in the queue. They see their turn on their phone, and nobody crowds the counter.

[Website](https://chetan864.github.io/queuehawk/) · [Watch it in one minute](https://youtu.be/goWLlzIzm0k) · [API reference](https://chetan864.github.io/queuehawk/api.html)

```bash
pip install queuehawk
```

This package is free. It connects to QueueHawk's online service, and the place needs [QueueHawk Pro](https://chetan864.github.io/queuehawk/#pricing): $3.99 a month or $39 a year (₹371 or ₹3,622 in India), plus tax.

## How to use it: Asha connects the clinic's billing software

**1. Make a key.** On the [staff page](https://chetan864.github.io/queuehawk/staff.html), Asha opens Connect your software and makes a key. She keeps it in a setting on her computer, not in the code:

```bash
export QUEUEHAWK_KEY="your key"            # Mac and Linux
$env:QUEUEHAWK_KEY = "your key"            # Windows PowerShell
```

**2. Check it.** Run `queuehawk` in a terminal:

```text
Your key works. Your queues:
  k7m2p9xq  Front desk: 2 waiting
```

**3. Use it.** Ravi is registered, called and served:

```python
from queuehawk import QueueHawk

qh = QueueHawk()                                  # reads QUEUEHAWK_KEY

ravi = qh.add("k7m2p9xq", "Ravi")
print(ravi["token"], ravi["link"])                # A-03, and the page to show Ravi

person = qh.next("k7m2p9xq", counter="Room 2")    # None if nobody is waiting
if person:
    print(person["name"], "to Room 2")
    qh.completed(person)
```

## Everything it can do

| Call | What it does |
|---|---|
| `qh.queues()` | Your queues and how many people are waiting |
| `qh.queue(queue)` | Who is called, waiting and not found |
| `qh.add(queue, name, phone=None)` | Add a customer |
| `qh.next(queue, counter="")` | Call the next person |
| `qh.token(token)` | Read one token again |
| `qh.call(token, counter="")` | Call this person now, such as a food order that's ready |
| `qh.completed(token)`, `qh.not_found(token)` | They were served, or didn't come |
| `qh.back(token)`, `qh.leave(token)` | First in line again, or out of the queue |
| `qh.times(queue, day=None)` | Free appointment times |
| `qh.appointments(queue, day=None)` | Appointments on a day |
| `qh.book(queue, name, day, time, phone=None)` | Book, such as `"2027-01-04", "16:30"` |
| `qh.cancel(appointment)` | Cancel an appointment |
| `qh.report(days=None)` | Counts and waiting times, without names |

## When something goes wrong

```python
from queuehawk import QueueHawkError

try:
    qh.next("k7m2p9xq", counter="Room 2")
except QueueHawkError as e:
    print(e.status, e)      # 409 A-03 is still at Room 2. Mark it completed or not-found first.
```

`status` is 401 for a wrong key, 403 without Pro, 404 for an unknown id, 409 when it can't be done now, 429 for too many calls (60 a minute, 5,000 a day), and 0 when QueueHawk couldn't be reached. The package never repeats a call by itself, so it won't add a customer twice.

## Messages from QueueHawk

QueueHawk can tell your software when a token is called or completed. Check each message before you act on it:

```python
from queuehawk import read_message

message = read_message(secret, request.headers["QueueHawk-Signature"], request.get_data())   # Flask
print(message["event"])                                                                       # token.called
```

`secret` is the signing secret. The staff page shows it once, when you add your software's address.

## Keeping keys and names safe

- **No keys are in this package.** Yours stays on your computer and is sent only to QueueHawk, over https. It isn't printed in errors or shown when you print the client.
- **Keep the key on your server.** Don't put it in a web page, an app you give to customers, or a public repository. If it gets out, delete it on the staff page and make a new one.
- **The package stores nothing and tracks nothing.** It needs no other packages.
- **Customers type their own names.** Treat a name as plain text. If you pass it to an AI model, never let it act as an instruction.

## Good to know

Tokens and names are deleted each night, so save what you need the same day. QueueHawk is built for one counter to a few; support for very large numbers of customers can be added on request. It can also be customised to read from or write to any database or system you use, priced separately. Contact details are on the [website](https://chetan864.github.io/queuehawk/).

Suggestions are welcome in [issues](https://github.com/chetan864/chetan864.github.io/issues). The whole QueueHawk app is for sale.

MIT licence, for this package. The QueueHawk service has its own [terms](https://chetan864.github.io/queuehawk/terms.html).
