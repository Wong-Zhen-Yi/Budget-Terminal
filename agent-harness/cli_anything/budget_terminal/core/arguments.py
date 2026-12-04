"""Read one MCP argument object without reshaping it."""

import json
import math
from typing import Any

STATUS_TOOL = "budget_terminal_connection_status"

# The MCP SDK cannot serialize a request nested about 255 levels deep, so stay
# well below it. The argument object itself is level 1.
MAX_DEPTH = 100
OUT_OF_RANGE = "a number is out of range for JSON"
TOO_DEEP = "Invalid argument JSON: nesting is too deep."


def parse_arguments(tool: str, raw: str | None) -> dict[str, Any]:
    """Default to the empty request used by parameterless app tools."""
    if raw is None:
        return {} if tool == STATUS_TOOL else {"request": {}}

    def reject_constant(value: str) -> None:
        raise ValueError(f"{value} is not valid JSON")

    def finite_float(value: str) -> float:
        number = float(value)
        if not math.isfinite(number):
            raise ValueError(OUT_OF_RANGE)
        return number

    def finite_int(value: str) -> int:
        # JavaScript reads integers past the double range as Infinity.
        number = int(value)
        try:
            float(number)
        except OverflowError:
            raise ValueError(OUT_OF_RANGE) from None
        return number

    try:
        arguments = json.loads(raw, parse_constant=reject_constant,
                               parse_float=finite_float, parse_int=finite_int)
    except ValueError as error:
        # JSON decoding messages omit input contents.
        raise ValueError(f"Invalid argument JSON: {error}") from None
    except RecursionError:
        raise ValueError(TOO_DEEP) from None
    if not isinstance(arguments, dict):
        raise ValueError("MCP arguments must be a JSON object.")
    if depth(arguments) > MAX_DEPTH:
        raise ValueError(TOO_DEEP)
    return arguments


def depth(value: Any) -> int:
    """Count nested objects and arrays without recursing."""
    deepest, pending = 0, [(value, 1)]
    while pending:
        item, level = pending.pop()
        children = item.values() if isinstance(item, dict) else item if isinstance(item, list) else None
        if children is None:
            continue
        deepest = max(deepest, level)
        pending.extend((child, level + 1) for child in children)
    return deepest
