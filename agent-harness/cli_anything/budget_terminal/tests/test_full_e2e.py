"""End-to-end tests through the installed CLI and the app's real MCP server.

The backend is the built stdio server (apps/desktop/out/mcp/server.mjs). Portfolio
workflows also run the app's real loopback bridge, dispatcher and portfolio store
in a temporary profile (tests/fixtures/portfolio_bridge.mts). No provider, browser,
Electron window, real profile or hardware is involved.

Set BUDGET_TERMINAL_REPO to the checkout when the tests do not run from it.
Run `npm run build:mcp` first. Missing prerequisites fail the tests, not skip them.
"""

import json
import os
import shutil
import subprocess
import sys
import uuid
from contextlib import contextmanager
from pathlib import Path

import pytest

TESTS = Path(__file__).resolve().parent
REPO = Path(os.environ.get("BUDGET_TERMINAL_REPO", TESTS.parents[3])).resolve()
DESKTOP = REPO / "apps" / "desktop"
SERVER = DESKTOP / "out" / "mcp" / "server.mjs"
FIXTURE = TESTS / "fixtures" / "portfolio_bridge.mts"
# Run tsx's entry module with node directly; the .bin shim is not executable on Windows.
TSX = next((root / "node_modules" / "tsx" / "dist" / "cli.mjs" for root in (DESKTOP, REPO)
            if (root / "node_modules" / "tsx" / "dist" / "cli.mjs").exists()),
           REPO / "node_modules" / "tsx" / "dist" / "cli.mjs")


def _resolve_cli(name):
    """Resolve the installed CLI command; fall back to python -m for development.

    Set CLI_ANYTHING_FORCE_INSTALLED=1 to require the installed command.
    """
    force = os.environ.get("CLI_ANYTHING_FORCE_INSTALLED", "").strip() == "1"
    path = shutil.which(name)
    if path:
        print(f"[_resolve_cli] Using installed command: {path}")
        return [path]
    if force:
        raise RuntimeError(f"{name} not found in PATH. Install with: pip install -e .")
    module = "cli_anything.budget_terminal.budget_terminal_cli"
    print(f"[_resolve_cli] Falling back to: {sys.executable} -m {module}")
    return [sys.executable, "-m", module]


CLI_BASE = _resolve_cli("cli-anything-budget-terminal")


def isolated_env(profile: Path) -> dict[str, str]:
    """Point every app path at the temporary profile."""
    env = {key: value for key, value in os.environ.items()
           if key not in {"BUDGET_TERMINAL_MCP_SERVER", "BUDGET_TERMINAL_DATA_DIR"}}
    env.update(APPDATA=str(profile.parent), LOCALAPPDATA=str(profile.parent),
               BUDGET_TERMINAL_DATA_DIR=str(profile))
    return env


def run_cli(args, profile: Path, *, stdin: str | None = None):
    return subprocess.run(
        CLI_BASE + ["--server", str(SERVER), "--data-dir", str(profile), "--timeout", "60", *args],
        input=stdin, capture_output=True, text=True, timeout=120, env=isolated_env(profile),
    )


def json_out(result) -> dict:
    assert result.stdout, result.stderr
    return json.loads(result.stdout)


@pytest.fixture(scope="session", autouse=True)
def prerequisites():
    assert SERVER.is_file(), f"Build the MCP server first: npm run build:mcp ({SERVER})"
    assert shutil.which("node"), "Node.js must be on PATH."


@pytest.fixture
def profile(tmp_path) -> Path:
    path = tmp_path / "BudgetTerminalElectron"
    path.mkdir()
    return path


@contextmanager
def portfolio_bridge(profile: Path, mode: str):
    """Run the real bridge, dispatcher and portfolio store in the temporary profile."""
    assert TSX.exists(), "Run npm install in the checkout so tsx is available."
    # A file, not a pipe, so a chatty fixture can never block on a full buffer.
    log = (profile.parent / "fixture.log").open("w+", encoding="utf-8")
    process = subprocess.Popen(
        [shutil.which("node"), str(TSX), str(FIXTURE), str(REPO), mode], cwd=DESKTOP,
        env=isolated_env(profile), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=log, text=True,
    )
    try:
        line = process.stdout.readline()
        if not line.startswith("READY "):
            process.kill()
            process.wait()
            log.seek(0)
            raise AssertionError(f"Fixture failed to start: {line}{log.read()}")
        info = json.loads(line[len("READY "):])
        assert Path(info["storePath"]).is_relative_to(profile), info
        print(f"\n  Fixture store: {info['storePath']}")
        yield info
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=20)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        log.close()
    assert not Path(info["descriptorPath"]).exists(), "Bridge left its runtime descriptor."


def read_portfolio(profile: Path) -> dict:
    result = run_cli(["--json", "tools", "call", "budget_terminal_portfolio"], profile)
    assert result.returncode == 0, result.stdout + result.stderr
    return json_out(result)["structuredContent"]


def fixture_book(content: dict, portfolio_id: str) -> dict:
    return next(p for p in content["data"]["portfolios"] if p["id"] == portfolio_id)


def stored_book(store: str, portfolio_id: str) -> dict:
    return json.loads(Path(store).read_text(encoding="utf-8"))["portfolios"][portfolio_id]


def set_cash(portfolio_id: str, amount: float, revision: str) -> list[str]:
    args = {"request": {"type": "setCash", "portfolioId": portfolio_id, "cashBalance": amount},
            "requestId": str(uuid.uuid4()), "expectedRevision": revision}
    return ["--json", "tools", "call", "budget_terminal_mutate_portfolio", "--args", json.dumps(args)]


class TestInstalledCommand:
    def test_help_lists_command_groups(self, profile):
        result = run_cli(["--help"], profile)
        assert result.returncode == 0
        for group in ("connection", "tools", "repl"):
            assert group in result.stdout

    def test_packaged_skill_ships_with_the_install(self):
        import cli_anything.budget_terminal as package

        skill = Path(package.__file__).parent / "skills" / "SKILL.md"
        text = skill.read_text(encoding="utf-8")
        assert text.startswith("---\nname: \"cli-anything-budget-terminal\"")
        assert "--json" in text

    def test_checkout_server_is_found_from_any_directory(self, profile):
        result = subprocess.run(
            CLI_BASE + ["--data-dir", str(profile), "--json", "connection", "status"],
            capture_output=True, text=True, timeout=60, env=isolated_env(profile),
        )
        # Reaching the server (and finding the profile closed) proves the default path.
        assert json_out(result)["structuredContent"]["error"]["code"] == "APP_CLOSED"

    def test_missing_server_is_a_structured_error(self, profile, tmp_path):
        result = subprocess.run(
            CLI_BASE + ["--server", str(tmp_path / "none.mjs"), "--json", "connection", "status"],
            capture_output=True, text=True, timeout=60, env=isolated_env(profile),
        )
        assert result.returncode == 1
        assert json_out(result)["error"]["code"] == "BACKEND_UNAVAILABLE"


class TestCatalogDiscovery:
    def test_live_catalog_includes_portfolio_tools(self, profile):
        result = run_cli(["--json", "tools", "list"], profile)
        assert result.returncode == 0, result.stderr
        names = {tool["name"] for tool in json_out(result)["tools"]}
        assert {"budget_terminal_portfolio", "budget_terminal_mutate_portfolio",
                "budget_terminal_connection_status"} <= names
        assert len(names) > 50

    def test_schema_shows_the_published_input_contract(self, profile):
        result = run_cli(["--json", "tools", "schema", "budget_terminal_mutate_portfolio"], profile)
        assert result.returncode == 0, result.stderr
        tool = json_out(result)
        assert tool["name"] == "budget_terminal_mutate_portfolio"
        assert {"request", "requestId"} <= set(tool["inputSchema"]["properties"])


class TestStructuredErrors:
    def test_closed_profile_reports_app_closed(self, profile):
        result = run_cli(["--json", "connection", "status"], profile)
        assert result.returncode == 1
        assert json_out(result)["structuredContent"]["error"]["code"] == "APP_CLOSED"

    def test_server_rejects_arguments_outside_the_schema(self, profile):
        result = run_cli(["--json", "tools", "call", "budget_terminal_portfolio",
                          "--args", '{"request": 5}'], profile)
        assert result.returncode == 1
        assert json_out(result)["structuredContent"]["error"]["code"] == "INVALID_ARGUMENTS"


class TestPortfolioWorkflow:
    def test_read_only_profile_refuses_edits_and_keeps_saved_data(self, profile):
        with portfolio_bridge(profile, "read-only") as info:
            pid, store = info["portfolioId"], info["storePath"]
            before = read_portfolio(profile)
            book = fixture_book(before, pid)
            assert book["name"] == "Harness Fixture"
            assert book["cashBalance"] == 1000
            assert book["holdings"]["SYNTH"]["shares"] == 10
            on_disk = stored_book(store, pid)

            result = run_cli(set_cash(pid, 1, before["meta"]["revision"]), profile)
            assert result.returncode == 1
            assert json_out(result)["structuredContent"]["error"]["code"] == "ACCESS_DENIED"

            assert stored_book(store, pid) == on_disk
            assert fixture_book(read_portfolio(profile), pid)["cashBalance"] == 1000

    def test_writable_profile_saves_an_edit_with_the_current_revision(self, profile):
        with portfolio_bridge(profile, "writable") as info:
            pid, store = info["portfolioId"], info["storePath"]
            before = read_portfolio(profile)

            result = run_cli(set_cash(pid, 2500, before["meta"]["revision"]), profile)
            assert result.returncode == 0, result.stdout + result.stderr

            assert stored_book(store, pid)["cashBalance"] == 2500
            after = read_portfolio(profile)
            assert fixture_book(after, pid)["cashBalance"] == 2500
            assert after["meta"]["revision"] != before["meta"]["revision"]

    def test_stale_revision_is_refused_without_overwriting(self, profile):
        with portfolio_bridge(profile, "writable") as info:
            pid, store = info["portfolioId"], info["storePath"]
            stale = read_portfolio(profile)["meta"]["revision"]
            assert run_cli(set_cash(pid, 2000, stale), profile).returncode == 0

            result = run_cli(set_cash(pid, 3000, stale), profile)
            assert result.returncode == 1
            error = json_out(result)["structuredContent"]["error"]
            assert error["code"] == "STALE_REVISION"
            assert stored_book(store, pid)["cashBalance"] == 2000


class TestRepl:
    def test_several_commands_continue_after_a_recoverable_error(self, profile):
        with portfolio_bridge(profile, "read-only") as info:
            script = "\n".join([
                "connection status",
                "tools call budget_terminal_portfolio --args '[1]'",
                "nonsense",
                "tools call budget_terminal_portfolio",
                "exit",
            ]) + "\n"
            result = run_cli(["--json", "repl"], profile, stdin=script)
            assert result.returncode == 0, result.stderr
            lines = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
            assert len(lines) == 4, result.stdout
            status, invalid, unknown, portfolio = lines
            assert status["isError"] is False
            assert invalid["error"]["code"] == "INVALID_ARGUMENTS"
            assert unknown["error"]["code"] == "INVALID_COMMAND"
            assert "Unknown command" in unknown["error"]["message"]
            assert fixture_book(portfolio["structuredContent"], info["portfolioId"])["cashBalance"] == 1000
