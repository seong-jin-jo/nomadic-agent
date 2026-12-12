/**
 * Nomad Agent — pure helpers (no I/O), split out so they can be unit-tested
 * without starting the CLI. Used by agent.ts.
 */
import net from "node:net";
import type { ChatMessage, ToolCall } from "./providers.js";

/**
 * Build the message that returns a tool's result to the model.
 *
 * OpenAI-compatible backends match a tool result to its call by `tool_call_id`
 * (the id the model emitted on the tool_call); sending `tool_name` instead
 * makes the next request a 400. Ollama has no ids and matches by `tool_name`.
 * Getting this wrong is why multi-step tool use broke on OpenAI-compatible
 * backends (the headline "rented GPU" path).
 */
export function toolResultMessage(provider: string, call: ToolCall, result: string): ChatMessage {
  if (provider === "openai") {
    return { role: "tool", tool_call_id: call.id ?? "", content: result };
  }
  return { role: "tool", tool_name: call.function.name, content: result };
}

const BLOCKED_V4 = [
  /^127\./,                       // loopback
  /^10\./,                        // private
  /^192\.168\./,                  // private
  /^169\.254\./,                  // link-local (incl. cloud metadata 169.254.169.254)
  /^172\.(1[6-9]|2\d|3[01])\./,   // private 172.16.0.0/12
  /^0\./,                         // "this host"
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // CGNAT 100.64.0.0/10
];

/**
 * True if a hostname or IP literal points at a private, loopback, link-local
 * or cloud-metadata address that a web-fetch tool must refuse (SSRF guard).
 * For a DNS name this returns false — resolve it and re-check the address.
 */
export function isBlockedHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (net.isIPv4(h)) return BLOCKED_V4.some((re) => re.test(h));
  if (net.isIPv6(h)) {
    if (h === "::1" || h === "::") return true;
    if (h.startsWith("fe80") || h.startsWith("fc") || h.startsWith("fd")) return true; // link-local / unique-local
    const mapped = h.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/); // IPv4-mapped IPv6
    if (mapped) return BLOCKED_V4.some((re) => re.test(mapped[1]));
    return false;
  }
  return false;
}
