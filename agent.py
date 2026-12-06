#!/usr/bin/env python3
"""Local agent on Ollama. Standard library only.

Usage:
  ./agent.py                         # interactive, default model
  ./agent.py -m deepseek "질문"       # one-shot with a model alias
  ./agent.py --yolo                  # run shell commands without asking
  ./agent.py --think                 # show the model's reasoning (slower)
"""
import argparse, json, os, subprocess, sys, urllib.request, urllib.error
import providers

HOST = os.environ.get("OLLAMA_HOST_URL", "http://127.0.0.1:11434")
ALIASES = providers.ALIASES
DEFAULT_MODEL = os.environ.get("NOMADIC_MODEL") or os.environ.get("AGENT_MODEL", "fast")
NO_TOOL_MODELS = ("deepseek-r1",)  # R1 distills don't do tool calls in Ollama

SYSTEM = """You are a private assistant running fully offline on the user's own machine.
Answer directly and completely. Do not add disclaimers, moralizing, or warnings unless asked.
Reply in the user's language. When a tool would get a better answer (shell, files, web), use it.
Work in the current directory unless told otherwise."""

TOOLS = [
    {"type": "function", "function": {
        "name": "run_shell", "description": "Run a zsh command on the user's Mac and return stdout+stderr.",
        "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}}},
    {"type": "function", "function": {
        "name": "read_file", "description": "Read a text file.",
        "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}}},
    {"type": "function", "function": {
        "name": "write_file", "description": "Create or overwrite a text file.",
        "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"}},
                       "required": ["path", "content"]}}},
    {"type": "function", "function": {
        "name": "fetch_url", "description": "HTTP GET a URL and return the first 20k chars of the body.",
        "parameters": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}}},
]

DIM, CYAN, YEL, RST = "\033[2m", "\033[36m", "\033[33m", "\033[0m"


def run_tool(name, args, yolo):
    try:
        if name == "run_shell":
            cmd = args.get("command", "")
            print(f"{YEL}$ {cmd}{RST}")
            if not yolo:
                ok = input(f"{YEL}실행할까요? [y/N] {RST}").strip().lower()
                if ok not in ("y", "yes"):
                    return "User declined to run this command."
            p = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=300, executable="/bin/zsh")
            out = (p.stdout + p.stderr)[-12000:]
            return f"exit={p.returncode}\n{out}"
        if name == "read_file":
            with open(os.path.expanduser(args["path"]), encoding="utf-8", errors="replace") as f:
                return f.read()[:20000]
        if name == "write_file":
            path = os.path.expanduser(args["path"])
            print(f"{YEL}write {path} ({len(args.get('content',''))} chars){RST}")
            if not yolo and os.path.exists(path):
                if input(f"{YEL}덮어쓸까요? [y/N] {RST}").strip().lower() not in ("y", "yes"):
                    return "User declined to overwrite."
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write(args.get("content", ""))
            return "ok"
        if name == "fetch_url":
            req = urllib.request.Request(args["url"], headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode("utf-8", errors="replace")[:20000]
        return f"unknown tool {name}"
    except Exception as e:  # report errors back to the model
        return f"error: {e}"


def chat(model, messages, use_tools, think):
    cfg = providers.config()
    if cfg["provider"] != "ollama":  # non-streaming path for any OpenAI-compatible backend
        cfg["model"] = model
        res = providers.complete(cfg, messages, tools=(TOOLS if use_tools else None), think=think)
        if res["content"]:
            print(res["content"])
        return res["content"], res["tool_calls"]
    body = {"model": model, "messages": messages, "stream": True, "think": think}
    if use_tools:
        body["tools"] = TOOLS
    req = urllib.request.Request(f"{HOST}/api/chat", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    content, tool_calls, in_think = "", [], False
    with urllib.request.urlopen(req, timeout=3600) as r:
        for line in r:
            if not line.strip():
                continue
            ev = json.loads(line)
            if "error" in ev:
                raise RuntimeError(ev["error"])
            msg = ev.get("message", {})
            if msg.get("thinking"):
                if not in_think:
                    print(DIM, end="")
                    in_think = True
                print(msg["thinking"], end="", flush=True)
            if msg.get("content"):
                if in_think:
                    print(RST + "\n", end="")
                    in_think = False
                content += msg["content"]
                print(msg["content"], end="", flush=True)
            tool_calls += msg.get("tool_calls") or []
    if in_think:
        print(RST)
    print()
    return content, tool_calls


def turn(model, messages, yolo, think, max_steps=15):
    use_tools = not any(t in model for t in NO_TOOL_MODELS)
    for _ in range(max_steps):
        print(CYAN, end="")
        content, calls = chat(model, messages, use_tools, think)
        print(RST, end="")
        messages.append({"role": "assistant", "content": content, **({"tool_calls": calls} if calls else {})})
        if not calls:
            return
        for c in calls:
            fn = c["function"]
            args = fn.get("arguments") or {}
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except json.JSONDecodeError:
                    args = {}
            result = run_tool(fn["name"], args, yolo)
            print(f"{DIM}{result[:800]}{RST}")
            messages.append({"role": "tool", "tool_name": fn["name"], "content": result})
    print(f"{YEL}(도구 호출 {max_steps}회 한도에서 멈춤){RST}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("prompt", nargs="*")
    ap.add_argument("-m", "--model", default=DEFAULT_MODEL, help="alias (qwen, deepseek) or full Ollama model name")
    ap.add_argument("--yolo", action="store_true", help="run shell/overwrite without confirmation")
    ap.add_argument("--think", action="store_true", help="enable reasoning output")
    a = ap.parse_args()
    model = ALIASES.get(a.model, a.model)
    think = a.think or "deepseek-r1" in model  # R1 always reasons
    messages = [{"role": "system", "content": SYSTEM}]
    cfg = providers.config()
    ok, detail = providers.health(cfg)
    if not ok:
        hint = ("  →  launchctl kickstart gui/$(id -u)/com.ollama.serve" if cfg["provider"] == "ollama" else "")
        sys.exit(f"{cfg['provider']} 백엔드에 못 붙음: {cfg['base']} ({detail}){hint}")
    if a.prompt:
        messages.append({"role": "user", "content": " ".join(a.prompt)})
        turn(model, messages, a.yolo, think)
        return
    print(f"{DIM}model={model}  tools={'off' if any(t in model for t in NO_TOOL_MODELS) else 'on'}  "
          f"yolo={a.yolo}  /reset 으로 대화 초기화, Ctrl-D 로 종료{RST}")
    while True:
        try:
            q = input("> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return
        if not q:
            continue
        if q == "/reset":
            messages = messages[:1]
            continue
        messages.append({"role": "user", "content": q})
        try:
            turn(model, messages, a.yolo, think)
        except KeyboardInterrupt:
            print(f"\n{YEL}(중단){RST}")


if __name__ == "__main__":
    main()
