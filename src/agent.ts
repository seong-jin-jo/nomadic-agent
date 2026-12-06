#!/usr/bin/env node
/**
 * Nomad Agent — the CLI agent loop (Node built-ins only).
 *
 * Usage:
 *   nomadic "write fizzbuzz to fb.py and run it"   one-shot
 *   nomadic                                        interactive REPL
 *   nomadic -m deepseek "..."                      pick a model alias
 *   nomadic --yolo                                 run shell without asking
 *   nomadic --think                                show the model's reasoning
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import * as providers from "./providers.js";
import type { ChatMessage, ToolCall } from "./providers.js";

const ALIASES = providers.ALIASES;
const DEFAULT_MODEL = process.env.NOMADIC_MODEL || process.env.AGENT_MODEL || "fast";
const NO_TOOL_MODELS = ["deepseek-r1"]; // R1 distills don't tool-call in Ollama

const SYSTEM = `You are a private assistant running fully offline on the user's own machine.
Answer directly and completely. Do not add disclaimers, moralizing, or warnings unless asked.
Reply in the user's language. When a tool would get a better answer (shell, files, web), use it.
Work in the current directory unless told otherwise.`;

const TOOLS = [
  { type: "function", function: { name: "run_shell", description: "Run a shell command and return stdout+stderr.", parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } } },
  { type: "function", function: { name: "read_file", description: "Read a text file.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "write_file", description: "Create or overwrite a text file.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "fetch_url", description: "HTTP GET a URL and return the first 20k chars of the body.", parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } } },
];

const DIM = "\x1b[2m", CYAN = "\x1b[36m", YEL = "\x1b[33m", RST = "\x1b[0m";

const expand = (p: string): string => (p.startsWith("~") ? resolve(homedir(), p.slice(1).replace(/^\/+/, "")) : resolve(p));

function ask(q: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(q, (a) => { rl.close(); res(a); }));
}

async function runTool(name: string, args: Record<string, any>, yolo: boolean): Promise<string> {
  try {
    if (name === "run_shell") {
      const cmd = args.command ?? "";
      console.log(`${YEL}$ ${cmd}${RST}`);
      if (!yolo) {
        const ok = (await ask(`${YEL}Run this? [y/N] ${RST}`)).trim().toLowerCase();
        if (ok !== "y" && ok !== "yes") return "User declined to run this command.";
      }
      const p = spawnSync(cmd, { shell: true, encoding: "utf-8", timeout: 300_000 });
      const out = ((p.stdout ?? "") + (p.stderr ?? "")).slice(-12000);
      return `exit=${p.status ?? "null"}\n${out}`;
    }
    if (name === "read_file") {
      return readFileSync(expand(args.path), "utf-8").slice(0, 20000);
    }
    if (name === "write_file") {
      const path = expand(args.path);
      const content = args.content ?? "";
      console.log(`${YEL}write ${path} (${content.length} chars)${RST}`);
      if (!yolo && existsSync(path)) {
        const ok = (await ask(`${YEL}Overwrite? [y/N] ${RST}`)).trim().toLowerCase();
        if (ok !== "y" && ok !== "yes") return "User declined to overwrite.";
      }
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content, "utf-8");
      return "ok";
    }
    if (name === "fetch_url") {
      const r = await fetch(args.url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(30000) });
      return (await r.text()).slice(0, 20000);
    }
    return `unknown tool ${name}`;
  } catch (e) {
    return `error: ${e instanceof Error ? e.message : String(e)}`;
  }
}

async function turn(model: string, messages: ChatMessage[], yolo: boolean, think: boolean, maxSteps = 15) {
  const useTools = !NO_TOOL_MODELS.some((t) => model.includes(t));
  const cfg = providers.config();
  cfg.model = model;
  for (let step = 0; step < maxSteps; step++) {
    const res = await providers.complete(cfg, messages, useTools ? TOOLS : undefined, think);
    if (res.content) console.log(`${CYAN}${res.content}${RST}`);
    const calls: ToolCall[] = res.toolCalls ?? [];
    messages.push({ role: "assistant", content: res.content, ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) return;
    for (const c of calls) {
      const fn = c.function;
      let args: Record<string, any> = (fn.arguments as any) ?? {};
      if (typeof args === "string") { try { args = JSON.parse(args); } catch { args = {}; } }
      const result = await runTool(fn.name, args, yolo);
      console.log(`${DIM}${result.slice(0, 800)}${RST}`);
      messages.push({ role: "tool", tool_name: fn.name, content: result });
    }
  }
  console.log(`${YEL}(stopped at ${maxSteps} tool-call steps)${RST}`);
}

function parseArgs(argv: string[]) {
  const a = { model: DEFAULT_MODEL, yolo: false, think: false, help: false, prompt: [] as string[] };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "-m" || v === "--model") a.model = argv[++i] ?? a.model;
    else if (v === "--yolo") a.yolo = true;
    else if (v === "--think") a.think = true;
    else if (v === "-h" || v === "--help") a.help = true;
    else a.prompt.push(v);
  }
  return a;
}

const HELP = `nomadic — vendor-agnostic agent loop

  nomadic "task"        one-shot
  nomadic               interactive REPL
  -m, --model <alias>   model alias (fast, qwen, deepseek) or full name
  --yolo                run shell / overwrite without confirmation
  --think               show the model's reasoning (slower)
  -h, --help            this help

Backend via env: NOMADIC_PROVIDER (ollama|openai), NOMADIC_BASE_URL,
NOMADIC_API_KEY, NOMADIC_MODEL. Default: local Ollama.`;

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) { console.log(HELP); return; }
  const model = ALIASES[a.model] ?? a.model;
  const think = a.think || model.includes("deepseek-r1");
  let messages: ChatMessage[] = [{ role: "system", content: SYSTEM }];

  const cfg = providers.config();
  const [ok, detail] = await providers.health(cfg);
  if (!ok) {
    const hint = cfg.provider === "ollama" ? "  ->  launchctl kickstart gui/$(id -u)/com.ollama.serve" : "";
    console.error(`${cfg.provider} backend unreachable: ${cfg.base} (${detail})${hint}`);
    process.exit(1);
  }

  if (a.prompt.length) { await turn(model, messages, a.yolo, think); return; }

  const toolsOn = !NO_TOOL_MODELS.some((t) => model.includes(t));
  console.log(`${DIM}model=${model}  tools=${toolsOn ? "on" : "off"}  yolo=${a.yolo}  /reset to clear, Ctrl-D to exit${RST}`);
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  rl.prompt();
  for await (const line of rl) {
    const q = line.trim();
    if (!q) { rl.prompt(); continue; }
    if (q === "/reset") { messages = messages.slice(0, 1); rl.prompt(); continue; }
    messages.push({ role: "user", content: q });
    try { await turn(model, messages, a.yolo, think); } catch (e) { console.error(`${YEL}${e instanceof Error ? e.message : e}${RST}`); }
    rl.prompt();
  }
  console.log();
}

main();
