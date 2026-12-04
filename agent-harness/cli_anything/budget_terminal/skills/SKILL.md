---
name: "cli-anything-budget-terminal"
description: "Operate Budget Terminal from the shell through its local MCP server: check the app connection, discover the live tool catalog and schemas, read saved portfolios and market research, and make permission-checked edits to saved records."
---

# cli-anything-budget-terminal

A command-line client for Budget Terminal's local MCP server. Every command
starts the app's own `server.mjs`, which forwards to the running desktop app. The
app applies its permissions, approvals, revision checks and write receipts, so
the CLI behaves exactly like any other MCP client.

## Prerequisites

- Node.js on `PATH`.
- A built MCP server: run `npm run build:mcp` in the Budget Terminal checkout.
  It writes `apps/desktop/out/mcp/server.mjs`.
- Budget Terminal open for reads and writes. With the app closed, tools return
  `APP_CLOSED`.
- Install: `pip install -e agent-harness` (Python 3.10+).

Point the CLI at the server with `--server PATH` or `BUDGET_TERMINAL_MCP_SERVER`.
Use `--data-dir` or `BUDGET_TERMINAL_DATA_DIR` only for a non-default app profile.

## Commands

| Command | Purpose |
| --- | --- |
| `connection status` | Is the app reachable from this profile? |
| `tools list` | Tool names (with `--json`: full input and output schemas). |
| `tools schema NAME` | Description, annotations and schemas for one tool. |
| `tools call NAME [--args JSON \| --args-file PATH]` | Call a tool with its complete argument object. |
| `repl` | Run several commands in one session (reads commands from stdin when not a TTY). |

Without `--args`, app tools receive `{"request": {}}` and `connection status`
receives `{}`.

## Examples

```bash
export BUDGET_TERMINAL_MCP_SERVER=~/Budget-Terminal-2.0/apps/desktop/out/mcp/server.mjs
cli-anything-budget-terminal --json connection status
cli-anything-budget-terminal tools list
cli-anything-budget-terminal --json tools schema budget_terminal_mutate_portfolio
cli-anything-budget-terminal --json tools call budget_terminal_portfolio
cli-anything-budget-terminal --json tools call budget_terminal_quotes \
  --args '{"request": {"holdings": ["NVDA"]}}'
```

Editing a saved record: read it first, then send the edit with a fresh
`requestId` and the read's `meta.revision`:

```bash
cli-anything-budget-terminal --json tools call budget_terminal_mutate_portfolio --args '{
  "request": {"type": "setCash", "portfolioId": "portfolio_1", "cashBalance": 2500},
  "requestId": "<new UUID>",
  "expectedRevision": "<meta.revision from the read>"
}'
```

## Guidance for agents

- Always pass `--json`. Output is the full MCP result: `structuredContent`,
  `content` and `isError`. Screenshot images arrive as MCP image blocks only in
  JSON mode.
- Exit status 1 means a tool error or a CLI error. Tool errors carry
  `structuredContent.error.code` (`APP_CLOSED`, `INVALID_ARGUMENTS`,
  `STALE_REVISION`, a permission refusal, and so on) and a `nextStep`.
  CLI errors are `{"error": {"code": ...}}` with `BACKEND_UNAVAILABLE`,
  `INVALID_ARGUMENTS` (bad or unreadable argument JSON, including numbers
  outside the double range and nesting deeper than 100 levels) or
  `UNKNOWN_TOOL`. Argument files and stdin are read as UTF-8.
- Exit status 2 means the command line itself was wrong (missing `NAME`, an
  unknown option or command). With `--json` it prints
  `{"error": {"code": "INVALID_COMMAND", ...}}` on stdout.
- Read `tools schema NAME` before calling an unfamiliar tool; the catalog
  is live and changes as the app changes.
- MCP access is read-only by default. Write permission and approval can only be
  changed by the user in the app's Settings. Do not retry a refused write with a new
  `requestId`.
- On `STALE_REVISION`, read the record again and reconsider the edit.
- If the transport fails during a write, check `budget_terminal_operation_status`
  with the original tool and `requestId`, then read the saved record before retrying.
- Writes change local records only. Nothing places broker orders.
