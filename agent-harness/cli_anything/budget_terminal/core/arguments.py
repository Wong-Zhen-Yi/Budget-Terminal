"""Read one MCP argument object without reshaping it."""

import json
from typing import Any

STATUS_TOOL = "budget_terminal_connection_status"


def parse_arguments(tool: str, raw: str | None) -> dict[str, Any]:
    """Default to the empty request used by parameterless app tools."""
    if raw is None:
        return {} if tool == STATUS_TOOL else {"request": {}}

    def reject_constant(value: str) -> None:
        raise ValueError(f"{value} is not valid JSON")

    try:
        arguments = json.loads(raw, parse_constant=reject_constant)
    except ValueError as error:
        # JSON decoding messages omit input contents.
        raise ValueError(f"Invalid argument JSON: {error}") from None
    if not isinstance(arguments, dict):
        raise ValueError("MCP arguments must be a JSON object.")
    return arguments
