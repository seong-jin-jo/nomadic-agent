#!/usr/bin/env node
/**
 * Nomad Agent — MCP stdio server (Node built-ins only).
 *
 * Exposes the backend model as a single MCP tool, `nomadic_ask`, so a host
 * agent (Claude Code, Codex, any MCP client) can delegate a prompt to YOUR
 * backend without leaving its own loop. Spawned once by the client, then
 * driven by newline-delimited JSON-RPC over stdin/stdout.
 *
 * Text generation only (no shell), so it is safe for a host agent to call.
 */
import { createInterface } from "node:readline";
import * as providers from "./providers.js";

const PROTOCOL = "2024-11-05";
const SERVER = { name: "nomadic", version: "0.3.0" };

const TOOL = {
  name: "nomadic_ask",
  description:
    "Ask a locally/self-hosted model (via Nomad Agent's provider backend) a question and get its text answer. Use for prompts you want answered by your own model instead of the host's.",
  inputSchema: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "The question or instruction." },
      model: { type: "string", description: "Optional model alias (fast, qwen, deepseek) or full name." },
      think: { type: "boolean", description: "Show the model's reasoning (slower)." },
    },
    required: ["prompt"],
  },
};

function send(msg: unknown) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function reply(id: unknown, result: unknown) {
  send({ jsonrpc: "2.0", id, result });
}

function replyError(id: unknown, code: number, message: string) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handle(req: any) {
  const { id, method, params } = req;
  if (method === "initialize") {
    reply(id, { protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: SERVER });
    return;
  }
  if (method === "notifications/initialized") return; // notification, no response
  if (method === "ping") { reply(id, {}); return; }
  if (method === "tools/list") { reply(id, { tools: [TOOL] }); return; }
  if (method === "tools/call") {
    const args = params?.arguments ?? {};
    if (params?.name !== TOOL.name) { replyError(id, -32602, `unknown tool ${params?.name}`); return; }
    try {
      const cfg = providers.config();
      if (args.model) cfg.model = providers.ALIASES[args.model] ?? args.model;
      const res = await providers.complete(
        cfg,
        [{ role: "user", content: String(args.prompt ?? "") }],
        undefined,
        Boolean(args.think),
      );
      reply(id, { content: [{ type: "text", text: res.content || "(empty response)" }] });
    } catch (e) {
      reply(id, { content: [{ type: "text", text: `error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });
    }
    return;
  }
  if (id !== undefined) replyError(id, -32601, `method not found: ${method}`);
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const s = line.trim();
  if (!s) return;
  let req: any;
  try { req = JSON.parse(s); } catch { return; }
  handle(req).catch((e) => {
    if (req?.id !== undefined) replyError(req.id, -32603, e instanceof Error ? e.message : String(e));
  });
});
