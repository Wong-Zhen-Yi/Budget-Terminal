# 0001 Agents run on the user's signed-in Claude Code and Codex CLIs

- Status: Accepted (2026-11-27)
- Where: `electron/services/agents*.ts`, `docs/agents.md`, `probe:cli-agents`, `probe:agent-privacy`

## Decision
The Agents page talks to the `claude` and `codex` command-line tools the user has already
signed in to. No API keys, no bundled agent runtime. The picker offers only each CLI's newest
low-cost model (latest Claude Haiku, latest GPT Luna); with no saved choice, Agents start on
Claude Haiku. Both CLIs run isolated (no user settings, plugins, hooks, skills or `CLAUDE.md`;
only Budget Terminal's MCP tools), and Budget Terminal never reads their credentials.

## Why
Usage counts against the plan the user already pays for, nothing secret is stored in the app,
and the repository stays free of provider keys (it is public).

## History
Between 2026-11-26 and 2026-11-27 this changed four times: Codex/Claude providers, then the
embedded Pi runtime only, then Pi with the Claude CLI as a model provider, then the two CLIs
directly. Do not reintroduce Pi or API-key providers without the user asking; Anthropic's terms
also rule out reading Claude.ai tokens on the user's behalf.

## Update (2026-12-10)
The user asked for Grok. Grok Build is a fourth runtime: the signed-in `grok` CLI over ACP (`grok agent stdio`), with the newest fast or mini model. Budget Terminal does not read `~/.grok/auth.json` and strips `XAI_API_KEY`. Tools are served on a per-conversation loopback MCP endpoint. Shell and file tools are refused through ACP permission requests, because `grok agent` has no headless tool allowlist. Pi and API-key providers stay out.

## Update (2026-12-08)
The user asked for a local agent. Ollama is a third runtime: one suitable tool-capable model (about 7B to 14B), talking only to the loopback Ollama API. It runs only when a discrete GPU is present. No API key, no bundled runtime, and no web search. Claude Haiku remains the default when Claude Code is ready. Pi and API-key providers stay out. Settings → Labs → Local agent downloads the official Ollama build into the user folder and pulls qwen3:8b when those buttons are selected, so setup does not require a separate terminal.

## Update (2026-12-11)
The user asked for local models to run the way Hermes Agent runs them, with the same models, and for Ollama to be removed. The local runtime is now a pinned llama.cpp server owned by the app, ported from Hermes (MIT) in `electron/services/localRuntime/`. This replaces the Ollama update above. A compatible GPU is still required: a discrete card or Apple silicon. The conversation, tools and approvals stay in Budget Terminal; only the model runtime follows Hermes. Hermes' own files and server are never changed.
