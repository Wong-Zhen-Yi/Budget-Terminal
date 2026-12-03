# cli-anything-budget-terminal

Shell access to Budget Terminal through the app's local MCP server. See
`skills/SKILL.md` for commands and agent guidance and `../../BUDGET-TERMINAL.md`
for the backend design.

## Install

```bash
cd agent-harness
uv venv .venv                    # or: python3 -m venv .venv
uv pip install --python .venv/bin/python -e '.[test]'
```

## Run

```bash
npm run build:mcp                # in the repository root
export BUDGET_TERMINAL_MCP_SERVER="$PWD/apps/desktop/out/mcp/server.mjs"
agent-harness/.venv/bin/cli-anything-budget-terminal --json connection status
agent-harness/.venv/bin/cli-anything-budget-terminal          # REPL
```

## Test

```bash
CLI_ANYTHING_FORCE_INSTALLED=1 PATH="$PWD/agent-harness/.venv/bin:$PATH" \
  python -m pytest agent-harness/cli_anything/budget_terminal/tests -v -s --tb=short
```

The end-to-end tests need the built MCP server and the checkout's `node_modules`
(for `tsx`). They start the app's real bridge, dispatcher and portfolio store in a
temporary profile and never touch your own profile or any network provider.
