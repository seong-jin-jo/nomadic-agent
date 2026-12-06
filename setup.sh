#!/usr/bin/env bash
# Nomad Agent — one-command setup (TypeScript / Node.js).
#   ./setup.sh             install deps, build, pull a small local model, link `nomadic`
#   ./setup.sh --no-model  skip the model pull (for remote / rented-GPU use)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"

NO_MODEL=0
[ "${1:-}" = "--no-model" ] && NO_MODEL=1

command -v node >/dev/null || { echo "Node.js >= 20 required. Install from https://nodejs.org"; exit 1; }
command -v npm  >/dev/null || { echo "npm required (ships with Node.js)"; exit 1; }

echo "==> npm install + build"
npm install            # 'prepare' script runs tsc -> dist/

if [ "$NO_MODEL" -eq 0 ]; then
  if command -v ollama >/dev/null; then
    echo "==> pulling a small local model (Ollama)"
    ollama pull huihui_ai/qwen3-abliterated:4b || echo "   (pull skipped/failed; you can pull later)"
  else
    echo "==> Ollama not found. Install it (https://ollama.com) or run with --no-model and use a remote backend."
  fi
fi

echo "==> linking the 'nomadic' command"
npm link >/dev/null 2>&1 && echo "   linked: nomadic" || echo "   (npm link failed; use 'node $HERE/dist/agent.js' directly)"

cat <<EOF

Done.
  nomadic "hello"                 # run against local Ollama (default)
  nomadic --help

Use a rented GPU / hosted endpoint instead of local:
  export NOMADIC_PROVIDER=openai
  export NOMADIC_BASE_URL=https://<host>/v1
  export NOMADIC_API_KEY=<key>          # if required
  export NOMADIC_MODEL=<model-name>

Register as an MCP tool for a host agent (Claude Code / Codex): see .mcp.json.example
  (command: node, args: ["$HERE/dist/mcp.js"])
EOF
