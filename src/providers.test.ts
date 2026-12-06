import { test } from "node:test";
import assert from "node:assert/strict";
import { config, ALIASES } from "./providers.js";

function withEnv(env: Record<string, string | undefined>, fn: () => void) {
  const keys = ["NOMADIC_PROVIDER", "NOMADIC_BASE_URL", "NOMADIC_API_KEY", "NOMADIC_MODEL", "AGENT_MODEL", "OLLAMA_HOST_URL"];
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) saved[k] = process.env[k];
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, env);
  try { fn(); } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}

test("defaults to local Ollama", () => {
  withEnv({}, () => {
    const c = config();
    assert.equal(c.provider, "ollama");
    assert.equal(c.base, "http://127.0.0.1:11434");
    assert.equal(c.model, ALIASES.fast); // "fast" alias resolves
  });
});

test("NOMADIC_PROVIDER=openai switches backend and default base", () => {
  withEnv({ NOMADIC_PROVIDER: "openai" }, () => {
    const c = config();
    assert.equal(c.provider, "openai");
    assert.equal(c.base, "http://127.0.0.1:8000/v1");
  });
});

test("explicit base URL wins and trailing slashes are trimmed", () => {
  withEnv({ NOMADIC_PROVIDER: "openai", NOMADIC_BASE_URL: "https://gpu.example/v1///" }, () => {
    assert.equal(config().base, "https://gpu.example/v1");
  });
});

test("model aliases resolve; unknown names pass through", () => {
  withEnv({ NOMADIC_MODEL: "qwen" }, () => assert.equal(config().model, ALIASES.qwen));
  withEnv({ NOMADIC_MODEL: "my-custom:latest" }, () => assert.equal(config().model, "my-custom:latest"));
});

test("legacy AGENT_MODEL and OLLAMA_HOST_URL are honored", () => {
  withEnv({ AGENT_MODEL: "deepseek" }, () => assert.equal(config().model, ALIASES.deepseek));
  withEnv({ OLLAMA_HOST_URL: "http://10.0.0.5:11434" }, () => assert.equal(config().base, "http://10.0.0.5:11434"));
});
