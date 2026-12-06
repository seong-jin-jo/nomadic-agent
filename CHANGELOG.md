# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- CI (GitHub Actions): build + test on Node 20 and 22 for every push and PR.
- First unit tests for the provider config resolver (`node:test`, zero deps).
- This changelog.

## [0.3.0] - 2026-12-07

### Changed
- Rewrote the core from Python to TypeScript/Node (zero runtime dependencies):
  `src/providers.ts`, `src/agent.ts`, `src/mcp.ts`. Installs via `npm`.

### Added
- Vendor-agnostic provider layer: Ollama and any OpenAI-compatible endpoint,
  selected by environment variables.
- MCP stdio server exposing the model as the `nomadic_ask` tool.
- Brand logo and a README section comparing language choices across agent CLIs.

### Fixed
- Long local-inference requests no longer abort with an opaque "fetch failed":
  chat POSTs use `node:http` instead of global fetch (undici's 300s headersTimeout).

[Unreleased]: https://github.com/seong-jin-jo/nomadic-agent/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/seong-jin-jo/nomadic-agent/releases/tag/v0.3.0
