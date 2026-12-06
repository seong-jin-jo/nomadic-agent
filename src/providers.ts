/**
 * Nomad Agent — model provider adapters (Node built-ins only).
 *
 * The whole point: the agent loop is NOT tied to any one model or vendor.
 * A provider is chosen at runtime from env, so the same agent runs on a free
 * local model (Ollama), a rented GPU endpoint, or any OpenAI-compatible API.
 *
 * Env (all optional; sensible local defaults):
 *   NOMADIC_PROVIDER   ollama | openai      (default: ollama)
 *   NOMADIC_BASE_URL   endpoint base URL     (default per provider)
 *   NOMADIC_API_KEY    bearer token          (openai-style providers)
 *   NOMADIC_MODEL      model name or alias   (default: a local 4B)
 *
 * Back-compat: OLLAMA_HOST_URL and AGENT_MODEL are still honored.
 */

export type ChatMessage = {
  role: string;
  content: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
  [k: string]: unknown;
};

export type ToolCall = { function: { name: string; arguments: unknown } };

export type Config = {
  provider: string;
  base: string;
  apiKey: string;
  model: string;
};

export type Completion = { content: string; toolCalls: ToolCall[] };

export const ALIASES: Record<string, string> = {
  fast: "huihui_ai/qwen3-abliterated:4b",
  qwen: "huihui_ai/qwen3-abliterated:8b",
  deepseek: "huihui_ai/deepseek-r1-abliterated:8b",
};

function defaultBase(provider: string): string {
  if (provider === "openai") return "http://127.0.0.1:8000/v1"; // e.g. vLLM on a rented GPU
  return process.env.OLLAMA_HOST_URL ?? "http://127.0.0.1:11434";
}

export function config(): Config {
  const provider = (process.env.NOMADIC_PROVIDER ?? "ollama").toLowerCase();
  const base = (process.env.NOMADIC_BASE_URL || defaultBase(provider)).replace(/\/+$/, "");
  const model = process.env.NOMADIC_MODEL || process.env.AGENT_MODEL || "fast";
  return {
    provider,
    base,
    apiKey: process.env.NOMADIC_API_KEY ?? "",
    model: ALIASES[model] ?? model,
  };
}

async function post(url: string, body: unknown, apiKey = ""): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return res.json();
}

/** Cheap reachability check per provider. */
export async function health(cfg: Config): Promise<[boolean, string]> {
  try {
    if (cfg.provider === "ollama") {
      const r = await fetch(`${cfg.base}/api/version`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    } else {
      const headers: Record<string, string> = cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
      const r = await fetch(`${cfg.base}/models`, { headers, signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    }
    return [true, "reachable"];
  } catch (e) {
    return [false, e instanceof Error ? e.message : String(e)];
  }
}

/** Non-streaming chat. Returns a uniform {content, toolCalls} for both backends. */
export async function complete(
  cfg: Config,
  messages: ChatMessage[],
  tools?: unknown[],
  think = false,
): Promise<Completion> {
  if (cfg.provider === "ollama") {
    const body: Record<string, unknown> = { model: cfg.model, messages, stream: false, think };
    if (tools) body.tools = tools;
    const data = await post(`${cfg.base}/api/chat`, body, cfg.apiKey);
    const msg = data.message ?? {};
    const reasoning = think && msg.thinking ? `[reasoning]\n${msg.thinking}\n\n[answer]\n` : "";
    return { content: reasoning + (msg.content ?? ""), toolCalls: msg.tool_calls ?? [] };
  }
  // OpenAI-compatible (vLLM, llama.cpp server, rented GPU, hosted APIs)
  const body: Record<string, unknown> = { model: cfg.model, messages, stream: false };
  if (tools) body.tools = tools;
  const data = await post(`${cfg.base}/chat/completions`, body, cfg.apiKey);
  const choice = (data.choices ?? [{}])[0]?.message ?? {};
  return { content: choice.content ?? "", toolCalls: choice.tool_calls ?? [] };
}
