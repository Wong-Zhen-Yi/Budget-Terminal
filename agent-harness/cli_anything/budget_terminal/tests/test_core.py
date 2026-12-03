"""Unit tests with synthetic values. No server, bridge or app profile."""

import json
from pathlib import Path

import pytest
from click.testing import CliRunner

from cli_anything.budget_terminal.budget_terminal_cli import cli
from cli_anything.budget_terminal.core.arguments import STATUS_TOOL, parse_arguments
from cli_anything.budget_terminal.utils.budget_terminal_backend import (
    Backend,
    BackendError,
)


class TestParseArguments:
    def test_status_tool_defaults_to_no_arguments(self):
        assert parse_arguments(STATUS_TOOL, None) == {}

    def test_app_tools_default_to_an_empty_request(self):
        assert parse_arguments("budget_terminal_portfolio", None) == {"request": {}}

    def test_object_is_passed_through_unchanged(self):
        raw = '{"request": {"type": "setCash", "cashBalance": 5}, "requestId": "x"}'
        assert parse_arguments("budget_terminal_mutate_portfolio", raw) == {
            "request": {"type": "setCash", "cashBalance": 5},
            "requestId": "x",
        }

    @pytest.mark.parametrize("raw", ['[1, 2]', '"text"', "3", "null"])
    def test_non_objects_are_rejected(self, raw):
        with pytest.raises(ValueError, match="must be a JSON object"):
            parse_arguments("budget_terminal_portfolio", raw)

    def test_invalid_json_is_rejected_without_echoing_input(self):
        with pytest.raises(ValueError, match="Invalid argument JSON") as error:
            parse_arguments("budget_terminal_portfolio", '{"secret-value": ')
        assert "secret-value" not in str(error.value)

    @pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])
    def test_non_standard_constants_are_rejected(self, constant):
        with pytest.raises(ValueError, match="not valid JSON"):
            parse_arguments("budget_terminal_portfolio", f'{{"request": {{"n": {constant}}}}}')


class TestBackendConfiguration:
    def test_missing_server_explains_how_to_build_it(self, tmp_path):
        backend = Backend(tmp_path / "missing.mjs", None, 5)
        with pytest.raises(BackendError, match="npm run build:mcp"):
            backend.parameters()

    def test_unset_server_is_a_configuration_error(self):
        with pytest.raises(BackendError, match="BUDGET_TERMINAL_MCP_SERVER"):
            Backend(None, None, 5).parameters()

    def test_data_dir_is_forwarded_as_an_absolute_profile_path(self, tmp_path):
        server = tmp_path / "server.mjs"
        server.write_text("", encoding="utf-8")
        params = Backend(server, Path("relative-profile"), 5).parameters()
        assert Path(params.env["BUDGET_TERMINAL_DATA_DIR"]).is_absolute()
        assert params.args == [str(server.resolve())]

    def test_profile_is_not_set_unless_requested(self, tmp_path):
        server = tmp_path / "server.mjs"
        server.write_text("", encoding="utf-8")
        assert "BUDGET_TERMINAL_DATA_DIR" not in Backend(server, None, 5).parameters().env


class FakeBackend:
    """Stands in for the MCP transport at the Backend.request boundary."""

    def __init__(self, result=None, error=None):
        self.result, self.error, self.calls = result, error, []

    def request(self, tool=None, arguments=None):
        self.calls.append((tool, arguments))
        if self.error:
            raise self.error
        return self.result


def run(backend, args):
    """Invoke the Click app with the transport replaced."""
    import cli_anything.budget_terminal.budget_terminal_cli as module

    original = module.Backend
    module.Backend = lambda *_: backend
    try:
        return CliRunner().invoke(cli, ["--server", "unused.mjs", *args])
    finally:
        module.Backend = original


class TestResultFormatting:
    def test_tool_error_exits_nonzero_and_keeps_the_payload(self):
        payload = {"isError": True, "content": [{"type": "text", "text": "Read-only."}]}
        result = run(FakeBackend(payload), ["--json", "tools", "call", "budget_terminal_portfolio"])
        assert result.exit_code == 1
        assert json.loads(result.stdout) == payload

    def test_text_mode_shows_structured_content(self):
        payload = {"isError": False, "content": [], "structuredContent": {"data": {"n": 1}}}
        result = run(FakeBackend(payload), ["tools", "call", "budget_terminal_portfolio"])
        assert result.exit_code == 0
        assert json.loads(result.stdout) == {"data": {"n": 1}}

    def test_image_results_point_to_json_mode(self):
        payload = {"content": [{"type": "image", "data": "AA==", "mimeType": "image/png"}]}
        result = run(FakeBackend(payload), ["tools", "call", "budget_terminal_screenshot"])
        assert "Use --json" in result.stdout

    def test_transport_failure_is_a_structured_error(self):
        backend = FakeBackend(error=BackendError("MCP transport failed (boom)."))
        result = run(backend, ["--json", "connection", "status"])
        assert result.exit_code == 1
        assert json.loads(result.stdout)["error"]["code"] == "BACKEND_UNAVAILABLE"

    def test_invalid_arguments_never_reach_the_backend(self):
        backend = FakeBackend({})
        result = run(backend, ["--json", "tools", "call", "x", "--args", "[1]"])
        assert result.exit_code == 1
        assert json.loads(result.stdout)["error"]["code"] == "INVALID_ARGUMENTS"
        assert backend.calls == []

    def test_args_and_args_file_are_exclusive(self, tmp_path):
        args_file = tmp_path / "args.json"
        args_file.write_text("{}", encoding="utf-8")
        result = run(FakeBackend({}), ["--json", "tools", "call", "x", "--args", "{}",
                                       "--args-file", str(args_file)])
        assert result.exit_code == 1
        assert "Choose --args or --args-file" in result.stdout

    def test_unknown_schema_is_reported(self):
        result = run(FakeBackend({"tools": [{"name": "a"}]}), ["--json", "tools", "schema", "b"])
        assert result.exit_code == 1
        assert json.loads(result.stdout)["error"]["code"] == "UNKNOWN_TOOL"
