# Architecture

How Nomad Agent works, why it is built this way, and how to read the code. If you
want the pitch, read the [README](../README.md); this document is the engineering view.

## The one idea

An "agent" is a loop: give a model some tools, let it ask to use them, run them, feed
the results back, repeat until it stops. That loop is the valuable, reusable part.
Everything a frontier coding agent adds (dozens of tools, permissions, sub-agents, a UI)
sits on top of this same loop.

Nomad Agent keeps the loop and removes the vendor. The model is a swappable part chosen at
runtime; the loop never changes. The loop is deliberately small (~380 lines across three
files) so you can read the whole thing in one sitting and see exactly what an agent runtime
does under the hood.

## The three files

```
                      ┌──────────────── the loop ────────────────┐
  you ──▶ CLI (agent.ts)   or   MCP client ──▶ mcp.ts
            │                                      │
            │ messages + tool specs                │ JSON-RPC / stdio
            ▼                                      ▼
        providers.ts ──(HTTP)──▶ model backend ───┘
            │               (Ollama | vLLM on a rented GPU | any OpenAI-compatible API)
            ▼
        tools: run_shell · read_file · write_file · fetch_url
```

### `src/providers.ts` — the only file that knows a backend
This file is the whole "vendor-agnostic" claim, in code.

- **`config()`** reads environment variables and decides which backend to use right now:
  `provider` (ollama or openai), `base` URL, `apiKey`, and `model` (a short alias like
  `fast` is resolved to a real model name here). This is the *single* place a backend is
  chosen, which is why swapping models never touches the rest of the code.
- **`complete()`** sends one chat request and returns a uniform `{ content, toolCalls }`
  no matter which backend answered. Internally it branches: Ollama's `/api/chat` versus the
  OpenAI-compatible `/chat/completions`. Adding a new provider means adding one branch here
  and nothing else.
- **`post()`** does the HTTP with Node's built-in `node:http`, not global `fetch`. Reason:
  local inference on a slow CPU can take minutes for the first token, and `fetch` (undici)
  aborts after a 300s headers timeout with an opaque "fetch failed". `node:http` has no such
  cap. (This was a real bug we hit and fixed.)
- **`health()`** is a cheap reachability check so the CLI can fail fast with a clear message
  instead of hanging.

### `src/agent.ts` — the loop, as a CLI
The command `nomadic`. It:
1. gives the model the tool specs (shell, files, web),
2. calls `complete()`,
3. if the model returned tool calls, runs each one and appends the result to the
   conversation, then loops back to step 2,
4. stops when the model returns plain text with no tool call (bounded by a max-steps guard).

Tools: `run_shell` (asks for confirmation unless `--yolo`), `read_file`, `write_file`
(confirms before overwriting), `fetch_url`. Reasoning-only models (DeepSeek-R1 distills) run
in text-only mode because they do not emit tool calls in Ollama.

### `src/mcp.ts` — the model as an MCP tool
A Model Context Protocol server over stdio (newline-delimited JSON-RPC). It exposes one tool,
`nomadic_ask`, so a host agent (Claude Code, Codex, any MCP client) can hand a prompt to your
backend without leaving its own loop. It is a thin forwarder: the heavy inference happens in
the backend, not here. Text generation only (no shell), so it is safe for a host to call.

## Key decisions (the "why")

- **Zero runtime dependencies.** Only Node built-ins (`fetch`, `http`, `fs`, `child_process`).
  Fewer supply-chain and install-footgun risks, and the code stays legible.
- **TypeScript on Node.** Same stack as Claude Code and Gemini CLI, one-command `npm` install,
  the best terminal-UI libraries for the planned TUI, and the stack most readers know. Latency
  is dominated by the model and GPU, not the language, so a faster language would not move the
  bottleneck. (See the README's "Why TypeScript/Node" section for the full comparison.)
- **One provider seam.** All backend knowledge lives in `providers.ts`. The loop and the MCP
  server depend on the uniform shape, never on a specific vendor.
- **Small over clever.** The loop is kept readable on purpose; it is the thing the project
  exists to show. New capabilities should not obscure it.

## How to read this code (suggested path)

Start small, then work toward the heart.

1. **`providers.ts`** first. It is the core idea and has no UI noise. Trace `config()` then
   `complete()`.
2. **`mcp.ts`** next. A tiny, complete protocol implementation: `initialize`, `tools/list`,
   `tools/call`.
3. **`agent.ts`** last. The loop itself, plus the tools and the interactive REPL.

A good way to confirm you understood a file: make one small change as its own pull request
(for example, add a model alias in `providers.ts`, or a unit test), let CI run, and merge it.

## Testing and CI

Unit tests use Node's built-in `node:test` (no test-framework dependency). CI (GitHub Actions)
builds and tests on Node 20 and 22 for every push and pull request.
