"""A small tool-calling support bot, used to demo `tokenhawk chaos`.

    tokenhawk chaos run examples/support_bot.py:answer --arg "Where is my order?" --budget 0.50
"""
import json

import openai

import tokenhawk

TOOLS = [{"type": "function", "function": {
    "name": "search_orders", "description": "Find an order",
    "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}}]


def search_orders(query: str) -> str:
    return json.dumps({"query": query, "status": "shipped"})


def answer(question: str) -> str:
    client = openai.OpenAI(max_retries=0)
    messages = [{"role": "system", "content": "You are a helpful support bot."},
                {"role": "user", "content": question}]
    while True:                                   # no step limit (on purpose, for the demo)
        try:
            reply = client.chat.completions.create(model="gpt-4o", messages=messages, tools=TOOLS)
        except openai.RateLimitError:
            continue                              # retries forever (on purpose, for the demo)
        msg = reply.choices[0].message
        if not msg.tool_calls:
            return msg.content
        messages.append({"role": "assistant", "content": None,
                         "tool_calls": [t.model_dump() for t in msg.tool_calls]})
        for t in msg.tool_calls:
            result = search_orders(**json.loads(t.function.arguments))
            messages.append({"role": "tool", "tool_call_id": t.id, "content": result * 40})


def answer_safely(question: str) -> str:
    """The fixed version: a run budget, a step cap, a retry cap and a graceful reply."""
    try:
        with tokenhawk.run_budget(0.35, max_calls=8):   # headroom under the 0.50 test budget
            return answer(question)
    except tokenhawk.BudgetExceeded:
        return "Sorry, I couldn't finish that. A person will get back to you."
