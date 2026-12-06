<p align="center">
  <img src="assets/logo.svg" width="460" alt="Nomad Agent">
</p>

<p align="center">
  <b>노마드 에이전트 · Nomad Agent</b><br>
  <i>특정 AI 회사에 묶이지 않는 에이전트 런타임</i>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-v0.2-6366F1">
  <img src="https://img.shields.io/badge/providers-Ollama%20%7C%20OpenAI--compatible-06B6D4">
  <img src="https://img.shields.io/badge/license-MIT-333">
</p>

---

**특정 AI 회사에 묶이지 않는 에이전트 런타임.** 로컬이든, 시간당 빌린 GPU든, 아무 OpenAI
호환 모델이든 환경변수 하나로 갈아끼워, 인프라 비용만으로 사실상 무제한 호출한다.
Claude Code·Codex가 하는 에이전트 루프에서 "벤더 종속"만 걷어낸 것이다.

> *A vendor-agnostic agent runtime. Point it at a local model, an hourly-rented GPU, or any
> OpenAI-compatible endpoint; swap the backend with one env var. You pay for infrastructure,
> not per-token vendor pricing, so calls are effectively unlimited.*

Claude Code와 Codex는 한 회사의 모델에 붙박인 에이전트 루프다. 노마드 에이전트는 같은 종류의
루프에서 그 종속만 떼어냈다. 루프(재사용되는 핵심)와 모델(갈아끼우는 부품)을 분리했고,
그 루프는 한자리에서 다 읽을 만큼 작다. 에이전트 런타임이 내부에서 정확히 무슨 일을 하는지
그대로 드러내는 것이 이 저장소의 목적이다.

```
$ nomadic "write fizzbuzz to fb.py and run it"
$ NOMADIC_PROVIDER=openai NOMADIC_BASE_URL=https://my-rented-gpu/v1 nomadic "..."
```

> Status: v0.2, local-first. Works today on Ollama and any OpenAI-compatible backend.
> TUI and a hosted "frontier-ish quality at ~1/10 the cost" option are on the roadmap.

---

## Why this exists

Three things people keep hitting with hosted agents:

1. **Lock-in.** Your agent only runs on the vendor's model. Switch models and you rewrite the harness.
2. **Metered cost.** Heavy use on a frontier vendor runs to hundreds of dollars a month.
3. **Policy limits.** The hosted model refuses some tasks on tone even when they're legal and yours.

Nomadic Agent decouples the *loop* (the valuable, reusable part) from the *model* (swappable).
The loop is small enough to read in one sitting, which is the point: it shows exactly what an
agent runtime does under the hood.

## Quickstart

TypeScript on Node.js (>= 20), zero runtime dependencies (built-in `fetch`, `fs`, `child_process`).

```bash
git clone <repo> && cd nomadic-agent
./setup.sh                 # npm install + build, pulls a small Ollama model, links `nomadic`
nomadic "한 줄로 자기소개 해봐"
```

No GPU? `./setup.sh --no-model` and point at a remote endpoint instead (see **Providers**).
Manual: `npm install` (compiles via `tsc`), then `node dist/agent.js "..."` or `npm link` for the `nomadic` command.

## Architecture

```
            ┌─────────────────────────── the agent loop ───────────────────────────┐
  you ─▶ CLI (nomadic)  or  MCP client (Claude Code) ─▶ src/mcp.ts
            │                                                     │
            │  messages + tool specs                              │ tools/call (JSON-RPC/stdio)
            ▼                                                     ▼
        src/providers.ts  ──(fetch)──▶  model backend  ──────────┘
            │                       (Ollama daemon  |  vLLM on rented GPU  |  any OpenAI API)
            │
            ▼
        tools: run_shell · read_file · write_file · fetch_url
```

- **`src/providers.ts`** — the only file that knows about a specific backend. One adapter for Ollama's
  `/api/chat`, one for the OpenAI `/chat/completions` shape. Adding a provider = adding one branch.
- **`src/agent.ts`** (`nomadic`) — the CLI loop: send messages + tool specs → model asks to call a tool →
  we run it → feed the result back → repeat until the model stops.
- **`src/mcp.ts`** — exposes the model as an MCP tool (`nomadic_ask`) so another agent (e.g. Claude
  Code) can delegate a prompt to your backend without leaving its own loop.

### The loop, concretely

1. Give the model a list of tools it may call (shell, files, web).
2. The model replies with either text (done) or a `tool_call` (JSON: name + arguments).
3. The runtime **executes** the tool and appends the result to the conversation.
4. Back to step 2 until the model returns text with no tool call. That is the entire "agent".

Frontier products add dozens of tools, permissions, sub-agents, and a UI on top — but this loop
is the core they all share.

## Why MCP (and what else there is)

The MCP server exists so a *host agent* (Claude Code) can call your model as a first-class tool.
Trade-offs vs the alternatives:

| Integration | How it's called | Spawn model | Best for |
|---|---|---|---|
| **MCP server** (this) | host spawns it **once**, then JSON-RPC tool calls | no per-task spawn; backend is a resident daemon | plugging your model into an existing agent (Claude Code/Codex), like a tool |
| CLI subprocess | `nomadic "..."` per task | new process per call | scripts, cron, piping |
| HTTP daemon | long-running server you POST to | always-on service | multiple clients, remote access |
| Library import | `import { complete } from "./providers.js"` | in-process | embedding in your own app |

MCP wins when you want "Claude refused this → hand it to my model" to feel native inside the host
agent, with no process juggling. The heavy inference still happens in the backend daemon, not in
the MCP server — the server is a thin forwarder.

## Why TypeScript/Node (and what others use)

Agent CLIs cluster around four languages. What the well-known ones are built in:

| Tool | Language | Install | Notes |
|---|---|---|---|
| **Claude Code** (Anthropic) | TypeScript / Node.js | `npm i -g` | the reference for this project's shape |
| **Codex CLI** (OpenAI) | TypeScript → **Rust** | `npm i -g` (TS wrapper) | rewrote the engine in Rust in 2025 for speed/security |
| **Gemini CLI** (Google) | TypeScript / Node.js | `npm i -g` | successor "Antigravity CLI" is Go |
| **Grok** (xAI) | Rust | binary | per third-party trackers; check xAI's repo for the current truth |
| **Aider** | Python | `pip install` | one of the most popular; pip-distributed |
| **DeepSeek** | — | — | a *model*, not an agent CLI; used through the tools above or any OpenAI-compatible API |

The trade-offs that matter for a small, readable, installable agent:

- **TypeScript/Node** — biggest ecosystem, `npm i -g` one-command global install, the best TUI
  libraries (Ink/React) for the planned terminal UI, and the stack most readers already know. Cost:
  it is not the fastest and needs a Node runtime. *This is what Claude Code and Gemini CLI use.*
- **Python** (Aider) — fastest to prototype and very readable, strong for ML-adjacent work. Cost:
  global-install/packaging is messier and TUI options are weaker.
- **Rust** (Codex engine, Grok) — single static binary, fast, secure, no runtime. Cost: slowest to
  build and iterate, and harder to read in one sitting, which works against a reference project.
- **Go** (Antigravity) — single binary, fast compile. Cost: smaller agent-tooling ecosystem.

**Why we chose TypeScript/Node.** The goals are (1) feel like Claude Code (same stack), (2) one-command
`npm` install, (3) a loop you can read in one sitting plus an easy path to a TUI (Ink), and (4) zero
runtime dependencies using only Node built-ins (`fetch`, `fs`, `child_process`). We are *not* optimizing
for raw speed: latency here is dominated by the model and the GPU, so Rust's main advantage does not move
the bottleneck, while Python's packaging friction would fight the "clone and run" goal. (Started as a
Python prototype; ported to TypeScript once the shape was proven.)

## Providers — bring your own model

Choose a backend entirely with env; the loop doesn't change.

| Provider | `NOMADIC_PROVIDER` | Backend | Cost model |
|---|---|---|---|
| Local (default) | `ollama` | Ollama daemon on your machine | free (your hardware) |
| Rented GPU | `openai` | vLLM/Ollama on a rented GPU exposing `/v1` | hourly GPU rate while on |
| Hosted API | `openai` | any OpenAI-compatible endpoint | that vendor's pricing |

```bash
export NOMADIC_PROVIDER=openai
export NOMADIC_BASE_URL=https://<host>/v1
export NOMADIC_API_KEY=<key>        # if the endpoint needs one
export NOMADIC_MODEL=<model-name>
```

Rent-and-use-locally: run vLLM on a rented GPU (RunPod/Vast/HF), open its OpenAI-compatible URL,
set the three env vars above. Same agent, a bigger brain, billed only while the GPU is on.

## Tools

`run_shell` (confirm unless `--yolo`), `read_file`, `write_file` (confirm on overwrite), `fetch_url`.
Reasoning models (e.g. DeepSeek-R1 distills) don't tool-call in Ollama and run in text-only mode.

## Limitations (read these)

- **Model quality is the model's, not ours.** A local 8B is far below a frontier model; it writes
  buggier code and shallower plans. The loop is honest, the brain is what you choose.
- **CPU is slow.** Without a GPU, even a small model can take minutes per answer on a loaded machine.
  For interactive speed, rent a GPU or use a hosted endpoint.
- **No sandbox.** `run_shell` runs real commands. Use `--yolo` only where you trust the model.
- **Tool-calling varies by model.** Not every open model emits clean tool calls.

## When to use it

Use it when you want to **not be locked to one vendor**, run on **cheap or free infra**, or run a
model that a hosted vendor won't. Don't use it when you need top-tier reasoning quality and don't
mind paying a frontier vendor — use Claude/Codex there. A sensible setup is both: frontier model for
hard design work, Nomadic Agent for the pieces you want cheap, private, or unrestricted.

## Roadmap

- [ ] TUI (terminal UI) for an interactive session, not just a REPL.
- [ ] More provider adapters (llama.cpp server, Anthropic/OpenAI native, LiteLLM).
- [ ] Streaming on the OpenAI-compatible path.
- [ ] A hosted option: rent GPU in bulk and offer frontier-adjacent quality at a fraction of
      vendor pricing (e.g. the monthly volume that costs hundreds on a vendor for far less).

## Safety

Nomadic Agent runs on infrastructure you control and does not add vendor content filters. That is a
feature for legitimate work a hosted model over-blocks. It is not a tool for harming others: do not
use it to attack systems or people you don't own or have permission to test, or to infringe others'
rights. You are responsible for what you run.
