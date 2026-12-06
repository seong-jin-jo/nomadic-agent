#!/usr/bin/env python3
"""Nomadic Agent — MCP (stdio) server.

Exposes the active model (local Ollama, rented GPU, or any OpenAI-compatible
endpoint) as a tool that an MCP client (Claude Code, etc.) can call. The client
spawns this server ONCE at startup and keeps it resident; tasks are JSON-RPC
tool calls, not new processes. Heavy inference happens in the model backend
(e.g. the already-running Ollama daemon), not here.

  MCP client --(tools/call)--> nomadic_mcp.py --(providers.complete)--> model backend

Provider is chosen by env (see providers.py). Standard library only.
"""
import json, sys
import providers

PROTO = "2024-11-05"
SYSTEM = ("You are a private assistant running on infrastructure the user controls. "
          "Answer directly and completely. Do not add disclaimers or moralizing unless asked. "
          "Reply in the user's language.")

TOOLS = [{
    "name": "nomadic_ask",
    "description": ("Ask the model the user has wired up through Nomadic Agent (local or rented, their choice). "
                    "Use for text tasks a vendor model declines on tone, or to run on a cheaper/free backend. "
                    "Returns the model's text."),
    "inputSchema": {
        "type": "object",
        "properties": {
            "prompt": {"type": "string", "description": "The full instruction or question."},
            "model": {"type": "string", "description": "Optional model/alias override (else uses NOMADIC_MODEL)."},
            "think": {"type": "boolean", "default": False, "description": "Show the model's reasoning first."},
        },
        "required": ["prompt"],
    },
}]


def run(args):
    cfg = providers.config()
    if args.get("model"):
        cfg["model"] = providers.ALIASES.get(args["model"], args["model"])
    if not args.get("prompt"):
        return "error: prompt is required"
    ok, detail = providers.health(cfg)
    if not ok:
        return f"error: {cfg['provider']} backend not reachable at {cfg['base']} ({detail})"
    try:
        msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": args["prompt"]}]
        return providers.complete(cfg, msgs, think=bool(args.get("think")))["content"]
    except Exception as e:
        return f"error: {e}"


def send(o):
    sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            m = json.loads(line)
        except json.JSONDecodeError:
            continue
        method, mid = m.get("method"), m.get("id")
        if method == "initialize":
            send({"jsonrpc": "2.0", "id": mid, "result": {
                "protocolVersion": PROTO, "capabilities": {"tools": {}},
                "serverInfo": {"name": "nomadic", "version": "0.2.0"}}})
        elif method == "notifications/initialized":
            pass
        elif method == "tools/list":
            send({"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}})
        elif method == "tools/call":
            text = run(m.get("params", {}).get("arguments", {}))
            send({"jsonrpc": "2.0", "id": mid, "result": {"content": [{"type": "text", "text": text}]}})
        elif method == "ping":
            send({"jsonrpc": "2.0", "id": mid, "result": {}})
        elif mid is not None:
            send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"method not found: {method}"}})


if __name__ == "__main__":
    main()
