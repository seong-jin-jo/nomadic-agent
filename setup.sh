#!/usr/bin/env bash
# Nomadic Agent — one-command local setup.
#   git clone <repo> && cd nomadic-agent && ./setup.sh
# Installs a local model backend (Ollama) if missing, pulls a small default
# model, and links the `nomadic` command. Skip the model step with --no-model
# if you only plan to use a remote/rented endpoint (set NOMADIC_PROVIDER=openai).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BIN="${NOMADIC_BIN:-/usr/local/bin}"
DEFAULT_MODEL="huihui_ai/qwen3-abliterated:4b"

echo "== Nomadic Agent setup =="

if [ "${1:-}" != "--no-model" ]; then
  if ! command -v ollama >/dev/null 2>&1; then
    echo "Ollama not found. Install it from https://ollama.com/download then re-run, or run with --no-model to use a remote endpoint."
    exit 1
  fi
  echo "-- pulling default model ($DEFAULT_MODEL) ..."
  ollama pull "$DEFAULT_MODEL"
fi

echo "-- linking commands into $BIN"
ln -sf "$HERE/agent.py" "$BIN/nomadic"
chmod +x "$HERE/agent.py" "$HERE/nomadic_mcp.py"

cat <<EOF

Done. Try:
  nomadic "한 줄로 자기소개 해봐"          # one-shot
  nomadic                                   # interactive REPL
  nomadic -m deepseek --think "..."         # pick a model, show reasoning

Pick a backend with env (default = local Ollama):
  export NOMADIC_PROVIDER=openai
  export NOMADIC_BASE_URL=https://<your-rented-gpu>/v1
  export NOMADIC_API_KEY=...
  export NOMADIC_MODEL=<model-name>

Use it from an MCP client (e.g. Claude Code) by adding .mcp.json:
  { "mcpServers": { "nomadic": { "command": "python3",
    "args": ["$HERE/nomadic_mcp.py"] } } }
EOF
