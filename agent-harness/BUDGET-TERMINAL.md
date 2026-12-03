# Budget Terminal CLI harness

Budget Terminal uses an Electron renderer, typed IPC handlers and TypeScript
services. Its MCP stdio server publishes tool schemas and forwards calls to an
authenticated loopback bridge. The desktop dispatcher applies permissions,
approvals, revision checks and mutation receipts. The Python CLI uses the stdio
server through the MCP SDK. It reads the published catalog at runtime.

| App action | CLI path | Backend |
| --- | --- | --- |
| Check Local MCP connectivity | `connection status` | Connection status tool |
| Find available operations | `tools list`, `tools schema` | MCP discovery |
| Read saved data or research | `tools call` | Shared app services |
| Edit a saved record | `tools call` with the full argument object | Dispatcher and native store |
| Capture a page | `tools call budget_terminal_screenshot` | Electron capture through MCP |

Native portfolio and finance records stay under app storage. The harness has
no separate project or session file. Each command uses the selected MCP server
and profile; REPL settings live in memory. App writes persist through the
desktop store and follow its normal approval flow. The app exposes no
general undo or transaction preview through MCP.

Screenshots are returned as native MCP image blocks in JSON mode. Screenshot
capture requires Electron and its screenshot permissions. The harness has no
independent renderer or preview bundle workflow. Desktop-only operations remain
available through the desktop interface.
