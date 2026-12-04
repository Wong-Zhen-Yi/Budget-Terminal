"""Read one MCP argument object without reshaping it."""

import json
import math
from typing import Any

STATUS_TOOL = "budget_terminal_connection_status"


def parse_arguments(tool: str, raw: str | None) -> dict[str, Any]:
    """Default to the empty request used by parameterless app tools."""
    if raw is None:
        return {} if tool == STATUS_TOOL else {"request": {}}

    def reject_constant(value: str) -> None:
        raise ValueError(f"{value} is not valid JSON")

    def finite_float(value: str) -> float:
        number = float(value)
        if not math.isfinite(number):
            raise ValueError("a number is out of range for JSON")
        return number

    def finite_int(value: str) -> int:
        # JavaScript reads integers past the double range as Infinity.
        number = int(value)
        try:
            float(number)
        except OverflowError:
            raise ValueError("a number is out of range for JSON") from None
        return number

    try:
        arguments = json.loads(raw, parse_constant=reject_constant,
                               parse_float=finite_float, parse_int=finite_int)
    except ValueError as error:
        # JSON decoding messages omit input contents.
        raise ValueError(f"Invalid argument JSON: {error}") from None
    except RecursionError:
        raise ValueError("Invalid argument JSON: nesting is too deep.") from None
    if not isinstance(arguments, dict):
        raise ValueError("MCP arguments must be a JSON object.")
    return arguments
