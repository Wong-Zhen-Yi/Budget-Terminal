"""Connect to Budget Terminal's native MCP stdio server."""

import asyncio
import shutil
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


class BackendError(RuntimeError):
    """The MCP adapter could not be located or used."""


@dataclass(frozen=True)
class Backend:
    """Configuration for one-shot connections to the same app profile."""

    server: Path | None
    data_dir: Path | None
    timeout: float

    def parameters(self) -> StdioServerParameters:
        """Resolve the launcher and let the native adapter locate the bridge."""
        if self.server is None or not self.server.is_file():
            raise BackendError(
                "Build the app's MCP server with npm run build:mcp, then set "
                "--server or BUDGET_TERMINAL_MCP_SERVER to its server.mjs."
            )
        node = shutil.which("node")
        if not node:
            raise BackendError("Install Node.js and make node available on PATH.")
        env = {}
        if self.data_dir is not None:
            env["BUDGET_TERMINAL_DATA_DIR"] = str(self.data_dir.resolve())
        return StdioServerParameters(
            command=node, args=[str(self.server.resolve())], env=env
        )

    async def _request(
        self, tool: str | None, arguments: dict[str, Any] | None
    ) -> dict[str, Any]:
        async with stdio_client(self.parameters()) as (read, write):
            async with ClientSession(
                read, write, read_timeout_seconds=timedelta(seconds=self.timeout)
            ) as session:
                await session.initialize()
                if tool is not None:
                    result = await session.call_tool(tool, arguments)
                    return result.model_dump(
                        mode="json", by_alias=True, exclude_none=True
                    )

                tools = []
                cursor = None
                while True:
                    page = await session.list_tools(cursor=cursor)
                    tools.extend(
                        item.model_dump(mode="json", by_alias=True, exclude_none=True)
                        for item in page.tools
                    )
                    cursor = page.nextCursor
                    if not cursor:
                        return {"tools": tools}

    def request(
        self, tool: str | None = None, arguments: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        """Discover or call a tool, leaving protocol tool results intact."""
        try:
            return asyncio.run(self._request(tool, arguments))
        except BackendError:
            raise
        except Exception as error:
            # A lost transport may interrupt a call after the app saved it.
            raise BackendError(
                f"MCP transport failed ({error}). For an uncertain write, "
                "check operation status and saved records before retrying."
            ) from None
