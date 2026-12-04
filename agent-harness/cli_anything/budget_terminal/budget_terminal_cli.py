"""Click command line and REPL for the Budget Terminal MCP catalog."""

import json
import os
import shlex
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, NoReturn

import click
from prompt_toolkit import PromptSession
from prompt_toolkit.history import InMemoryHistory

from cli_anything.budget_terminal.core.arguments import STATUS_TOOL, parse_arguments
from cli_anything.budget_terminal.utils.budget_terminal_backend import (
    Backend,
    BackendError,
)
from cli_anything.budget_terminal.utils.repl_skin import ReplSkin


def emit(ctx: click.Context, payload: dict[str, Any], *, failed: bool = False) -> None:
    """Preserve the full MCP result in JSON mode and use its data in text mode."""
    if ctx.obj["json_mode"]:
        click.echo(json.dumps(payload, ensure_ascii=True, allow_nan=False))
    else:
        display = payload.get("structuredContent", payload)
        click.echo(json.dumps(display, indent=2, ensure_ascii=True), err=failed)
        if any(item.get("type") == "image" for item in payload.get("content", [])):
            click.echo("Use --json to include the native image blocks.")
    if failed:
        ctx.exit(1)


def fail(ctx: click.Context, code: str, message: str) -> NoReturn:
    """Report a CLI-side error in the same shape everywhere and exit 1."""
    emit(ctx, cli_error(code, message), failed=True)
    raise AssertionError("emit exits on failure")


def cli_error(code: str, message: str) -> dict[str, Any]:
    return {"error": {"code": code, "message": message}}


def default_server() -> Path | None:
    """Use the checkout's built server when the harness is installed from it."""
    candidate = Path(__file__).resolve().parents[3] / "apps/desktop/out/mcp/server.mjs"
    return candidate if candidate.is_file() else None


def request(
    ctx: click.Context, tool: str | None = None, args: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Normalize transport failures while retaining backend tool errors."""
    try:
        return ctx.obj["backend"].request(tool, args)
    except BackendError as error:
        fail(ctx, "BACKEND_UNAVAILABLE", str(error))


def echo_invalid_command(message: str) -> None:
    click.echo(json.dumps(cli_error("INVALID_COMMAND", message), ensure_ascii=True))


class JsonUsageError(click.ClickException):
    """A Click usage error printed to stdout as the CLI's JSON error object."""

    def __init__(self, error: click.ClickException) -> None:
        super().__init__(error.format_message())
        self.exit_code = error.exit_code

    def show(self, file: Any = None) -> None:
        echo_invalid_command(self.message)


class Cli(click.Group):
    """Report usage errors as JSON when --json is set, keeping Click's exit codes."""

    def make_context(self, info_name: str | None, args: list[str],
                     parent: click.Context | None = None, **extra: Any) -> click.Context:
        # If the root options fail to parse there are no params to read, so
        # look for --json before the subcommand name.
        json_mode = "--json" in args[:next(
            (i for i, arg in enumerate(args) if arg in self.commands), len(args))]
        with as_json(json_mode):
            return super().make_context(info_name, args, parent, **extra)

    def invoke(self, ctx: click.Context) -> Any:
        with as_json(bool(ctx.params.get("json_mode"))):
            return super().invoke(ctx)


@contextmanager
def as_json(json_mode: bool) -> Iterator[None]:
    try:
        yield
    except click.ClickException as error:
        if json_mode:
            raise JsonUsageError(error) from None
        raise


@click.group(cls=Cli, invoke_without_command=True)
@click.option("--server", type=click.Path(path_type=Path),
              envvar="BUDGET_TERMINAL_MCP_SERVER",
              help="Path to the built Budget Terminal MCP server.mjs. Defaults to "
                   "the checkout's build when installed from the repository.")
@click.option("--data-dir", type=click.Path(file_okay=False, path_type=Path),
              envvar="BUDGET_TERMINAL_DATA_DIR",
              help="Budget Terminal profile directory.")
@click.option("--timeout", type=click.IntRange(1, 3600), default=610, show_default=True,
              help="MCP response timeout in seconds. The default outlasts the "
                   "server's own 600 s call limit so its error arrives first.")
@click.option("--json", "json_mode", is_flag=True, help="Return machine-readable JSON.")
@click.version_option(package_name="cli-anything-budget-terminal")
@click.pass_context
def cli(ctx: click.Context, server: Path | None, data_dir: Path | None,
        timeout: int, json_mode: bool) -> None:
    """Operate Budget Terminal through its local MCP server."""
    if server is None:
        server = default_server()
    ctx.obj = {"backend": Backend(server, data_dir, timeout), "json_mode": json_mode}
    if ctx.invoked_subcommand is None:
        ctx.invoke(repl)


@cli.group()
def connection() -> None:
    """Check the connection to the selected app profile."""


@connection.command()
@click.pass_context
def status(ctx: click.Context) -> None:
    """Query local MCP connection status."""
    result = request(ctx, STATUS_TOOL, {})
    emit(ctx, result, failed=bool(result.get("isError")))


@cli.group()
def tools() -> None:
    """Discover and call operations from the native catalog."""


@tools.command("list")
@click.pass_context
def list_tools(ctx: click.Context) -> None:
    """List MCP tools. JSON mode includes their complete schemas."""
    result = request(ctx)
    if ctx.obj["json_mode"]:
        emit(ctx, result)
    else:
        for tool in result["tools"]:
            click.echo(f'{tool["name"]}  {tool.get("title", "")}'.rstrip())


@tools.command()
@click.argument("name")
@click.pass_context
def schema(ctx: click.Context, name: str) -> None:
    """Show the description and schemas for NAME."""
    for tool in request(ctx)["tools"]:
        if tool["name"] == name:
            emit(ctx, tool)
            return
    fail(ctx, "UNKNOWN_TOOL", "Tool not found.")


@tools.command()
@click.argument("name")
@click.option("--args", "raw", help="Complete MCP argument object as JSON.")
@click.option("--args-file", type=click.Path(dir_okay=False, allow_dash=True),
              help="Read the argument object from a file, or use - for stdin.")
@click.pass_context
def call(ctx: click.Context, name: str, raw: str | None, args_file: str | None) -> None:
    """Call NAME using its published argument schema."""
    try:
        if args_file is not None:
            if raw is not None:
                raise ValueError("Choose --args or --args-file.")
            if args_file == "-":
                if ctx.obj.get("repl"):
                    raise ValueError("Pass a file path inside the REPL.")
                raw = sys.stdin.buffer.read().decode("utf-8")
            else:
                # Read here, not in Click, so a missing file is INVALID_ARGUMENTS.
                raw = Path(args_file).read_text(encoding="utf-8")
        args = parse_arguments(name, raw)
    except (OSError, ValueError) as error:
        fail(ctx, "INVALID_ARGUMENTS", str(error))
    result = request(ctx, name, args)
    emit(ctx, result, failed=bool(result.get("isError")))


@cli.command()
@click.pass_context
def repl(ctx: click.Context) -> None:
    """Run several commands against the configured profile."""
    if ctx.obj.get("repl"):
        raise click.UsageError("A REPL is already running.")
    ctx.obj["repl"] = True
    interactive = sys.stdin.isatty() and not ctx.obj["json_mode"]
    skin = ReplSkin("budget_terminal", version="0.1.0", history_file=os.devnull)
    session = None
    if interactive:
        skin.print_banner()
        session = PromptSession(history=InMemoryHistory(), style=skin.get_prompt_style())
    commands = {
        "connection status": "Check the app connection",
        "tools list": "List available tools",
        "tools schema NAME": "Show a tool's schemas",
        "tools call NAME": "Call a tool",
        "exit": "Close the REPL",
    }
    while True:
        try:
            line = skin.get_input(session) if interactive else next(sys.stdin)
            args = shlex.split(line)
            if not args:
                continue
            if args in (["exit"], ["quit"]):
                break
            if args == ["help"]:
                if ctx.obj["json_mode"]:
                    emit(ctx, {"commands": commands})
                else:
                    skin.help(commands)
                continue
            # Replay a child command with the existing context, including its
            # profile and JSON mode. The root callback does not run again.
            command = cli.get_command(ctx, args[0])
            if command is None:
                raise click.UsageError(f"Unknown command {args[0]!r}.")
            with command.make_context(args[0], args[1:], parent=ctx) as child:
                command.invoke(child)
        except (EOFError, StopIteration, KeyboardInterrupt):
            break
        except click.exceptions.Exit:
            continue
        except (click.ClickException, ValueError) as error:
            if ctx.obj["json_mode"]:
                echo_invalid_command(str(error))
            elif interactive:
                skin.error(str(error))
            else:
                click.echo(str(error), err=True)
    if interactive:
        skin.print_goodbye()


def main() -> None:
    """Run the installed console entry point."""
    cli()


if __name__ == "__main__":
    main()
