/**
 * Reproduction tests for the review findings fixed in this change.
 * Zero dependencies — Node's built-in test runner (`node --test`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolResultMessage, isBlockedHostname } from "./util.js";
import type { ToolCall } from "./providers.js";

const call: ToolCall = { id: "call_abc123", type: "function", function: { name: "run_shell", arguments: { command: "ls" } } };

// Finding #1 — multi-step tool use broke on OpenAI-compatible backends because
// the tool result was returned with `tool_name` (Ollama's shape) instead of
// the `tool_call_id` OpenAI requires, 400-ing the second request.
test("openai tool result carries tool_call_id, not tool_name", () => {
  const m = toolResultMessage("openai", call, "hi");
  assert.equal(m.role, "tool");
  assert.equal(m.tool_call_id, "call_abc123");
  assert.equal(m.content, "hi");
  assert.equal(m.tool_name, undefined);
});

test("ollama tool result carries tool_name, not tool_call_id", () => {
  const m = toolResultMessage("ollama", call, "hi");
  assert.equal(m.role, "tool");
  assert.equal(m.tool_name, "run_shell");
  assert.equal(m.tool_call_id, undefined);
});

// Finding #3 — fetch_url had no SSRF guard. These are the addresses it must
// refuse, and the public ones it must still allow.
test("isBlockedHostname blocks private, loopback, link-local and metadata", () => {
  for (const h of [
    "127.0.0.1", "localhost", "foo.local", "svc.internal",
    "10.0.0.5", "192.168.1.1", "172.16.0.9", "172.31.255.1",
    "169.254.169.254", "0.0.0.0", "100.64.0.1",
    "::1", "[::1]", "::ffff:127.0.0.1", "fd00::1", "fe80::1",
  ]) {
    assert.equal(isBlockedHostname(h), true, `${h} should be blocked`);
  }
});

test("isBlockedHostname allows public hosts", () => {
  for (const h of ["example.com", "api.openai.com", "8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1"]) {
    assert.equal(isBlockedHostname(h), false, `${h} should be allowed`);
  }
});
