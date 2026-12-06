#!/usr/bin/env python3
"""Nomadic Agent — model provider adapters (standard library only).

The whole point of Nomadic Agent: the agent loop is NOT tied to any one model
or vendor. A provider is chosen at runtime from env, so the same agent runs on
a free local model (Ollama), a rented GPU endpoint, or any OpenAI-compatible API.

Env (all optional; sensible local defaults):
  NOMADIC_PROVIDER   ollama | openai        (default: ollama)
  NOMADIC_BASE_URL   endpoint base URL       (default per provider)
  NOMADIC_API_KEY    bearer token            (openai-style providers)
  NOMADIC_MODEL      model name or alias     (default: a local 4B)

Back-compat: OLLAMA_HOST_URL and AGENT_MODEL are still honored.
"""
import json, os, urllib.request

ALIASES = {
    "fast": "huihui_ai/qwen3-abliterated:4b",
    "qwen": "huihui_ai/qwen3-abliterated:8b",
    "deepseek": "huihui_ai/deepseek-r1-abliterated:8b",
}

_DEFAULT_BASE = {
    "ollama": os.environ.get("OLLAMA_HOST_URL", "http://127.0.0.1:11434"),
    "openai": "http://127.0.0.1:8000/v1",  # e.g. a vLLM server on a rented GPU
}


def config():
    """Resolve the active provider config from env."""
    provider = os.environ.get("NOMADIC_PROVIDER", "ollama").lower()
    base = os.environ.get("NOMADIC_BASE_URL") or _DEFAULT_BASE.get(provider, _DEFAULT_BASE["ollama"])
    model = os.environ.get("NOMADIC_MODEL") or os.environ.get("AGENT_MODEL", "fast")
    return {"provider": provider, "base": base.rstrip("/"),
            "api_key": os.environ.get("NOMADIC_API_KEY", ""), "model": ALIASES.get(model, model)}


def _post(url, body, api_key=""):
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers)
    return urllib.request.urlopen(req, timeout=3600)


def health(cfg):
    """Return (ok, detail). Cheap reachability check per provider."""
    try:
        if cfg["provider"] == "ollama":
            urllib.request.urlopen(f"{cfg['base']}/api/version", timeout=5)
        else:
            urllib.request.urlopen(urllib.request.Request(
                f"{cfg['base']}/models", headers={"Authorization": f"Bearer {cfg['api_key']}"} if cfg["api_key"] else {}),
                timeout=5)
        return True, "reachable"
    except Exception as e:
        return False, str(e)


def complete(cfg, messages, tools=None, think=False):
    """Non-streaming chat. Returns {"content": str, "tool_calls": list} uniformly."""
    if cfg["provider"] == "ollama":
        body = {"model": cfg["model"], "messages": messages, "stream": False, "think": think}
        if tools:
            body["tools"] = tools
        with _post(f"{cfg['base']}/api/chat", body, cfg["api_key"]) as r:
            data = json.loads(r.read())
        msg = data.get("message", {})
        out = ("[reasoning]\n" + msg["thinking"] + "\n\n[answer]\n") if (think and msg.get("thinking")) else ""
        return {"content": out + (msg.get("content") or ""), "tool_calls": msg.get("tool_calls") or []}
    # OpenAI-compatible (vLLM, llama.cpp server, rented GPU, hosted APIs)
    body = {"model": cfg["model"], "messages": messages, "stream": False}
    if tools:
        body["tools"] = tools
    with _post(f"{cfg['base']}/chat/completions", body, cfg["api_key"]) as r:
        data = json.loads(r.read())
    choice = (data.get("choices") or [{}])[0].get("message", {})
    return {"content": choice.get("content") or "", "tool_calls": choice.get("tool_calls") or []}
