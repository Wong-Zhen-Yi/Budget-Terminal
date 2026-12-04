# CLI-Anything verification

## Test plan

Inventory: `test_core.py` 37 unit tests; `test_full_e2e.py` 12 end-to-end tests.

- `test_core.py` covers argument handling (default requests, JSON objects, invalid
  JSON, nonobjects, numbers outside the double range and excessive nesting),
  backend configuration failures, result formatting, tool error exit status,
  argument files and JSON usage errors using synthetic values.
- `test_full_e2e.py` runs the installed command from outside the checkout.
  Validate help and the packaged skill, discover the live catalog and one schema,
  and check structured errors with a closed profile and invalid arguments.
- The portfolio workflow starts the real loopback bridge and dispatcher with
  the application's portfolio service and an isolated store. Seed a synthetic
  portfolio, read its revision, attempt a read-only edit and verify the
  persisted JSON and CLI result still contain the original data. All unrelated
  routes fail closed in the fixture. No provider, browser, Electron window,
  regular profile or hardware is part of this test.
- Writable workflows in the same fixture: an edit with the current revision is
  saved to the store, and a second edit with the old revision returns
  `STALE_REVISION` and leaves the saved value alone.
- Exercise multiple commands in one REPL, including a recoverable error.

## Test Results

Last run: 2026-12-04, Python 3.11 in a uv-managed venv (`uv venv .venv`; this
machine's system Python lacks ensurepip), Node v26.13.1,
`CLI_ANYTHING_FORCE_INSTALLED=1 python -m pytest cli_anything/budget_terminal/tests -v -s --tb=short`

`[_resolve_cli] Using installed command: agent-harness/.venv/bin/cli-anything-budget-terminal`

```
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_status_tool_defaults_to_no_arguments PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_app_tools_default_to_an_empty_request PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_object_is_passed_through_unchanged PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_non_objects_are_rejected[[1, 2]] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_non_objects_are_rejected["text"] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_non_objects_are_rejected[3] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_non_objects_are_rejected[null] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_invalid_json_is_rejected_without_echoing_input PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_non_standard_constants_are_rejected[NaN] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_non_standard_constants_are_rejected[Infinity] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_non_standard_constants_are_rejected[-Infinity] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_numbers_beyond_double_range_are_rejected[1e400] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_numbers_beyond_double_range_are_rejected[-1e400] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_numbers_beyond_double_range_are_rejected[number2] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_large_finite_numbers_are_kept PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_excessive_nesting_is_invalid_json[100] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_excessive_nesting_is_invalid_json[300] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_excessive_nesting_is_invalid_json[5000] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestParseArguments::test_nesting_up_to_the_limit_is_kept PASSED
cli_anything/budget_terminal/tests/test_core.py::TestBackendConfiguration::test_missing_server_explains_how_to_build_it PASSED
cli_anything/budget_terminal/tests/test_core.py::TestBackendConfiguration::test_unset_server_is_a_configuration_error PASSED
cli_anything/budget_terminal/tests/test_core.py::TestBackendConfiguration::test_data_dir_is_forwarded_as_an_absolute_profile_path PASSED
cli_anything/budget_terminal/tests/test_core.py::TestBackendConfiguration::test_profile_is_not_set_unless_requested PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_tool_error_exits_nonzero_and_keeps_the_payload PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_text_mode_shows_structured_content PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_image_results_point_to_json_mode PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_transport_failure_is_a_structured_error PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_invalid_arguments_never_reach_the_backend PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_args_and_args_file_are_exclusive PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_usage_errors_are_structured_in_json_mode[args0] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_usage_errors_are_structured_in_json_mode[args1] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_usage_errors_are_structured_in_json_mode[args2] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_usage_errors_are_structured_in_json_mode[args3] PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_usage_errors_stay_plain_text_without_json PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_missing_args_file_is_an_argument_error PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_args_file_dash_reads_stdin_as_utf8 PASSED
cli_anything/budget_terminal/tests/test_core.py::TestResultFormatting::test_unknown_schema_is_reported PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestInstalledCommand::test_help_lists_command_groups PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestInstalledCommand::test_packaged_skill_ships_with_the_install PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestInstalledCommand::test_checkout_server_is_found_from_any_directory PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestInstalledCommand::test_missing_server_is_a_structured_error PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestCatalogDiscovery::test_live_catalog_includes_portfolio_tools PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestCatalogDiscovery::test_schema_shows_the_published_input_contract PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestStructuredErrors::test_closed_profile_reports_app_closed PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestStructuredErrors::test_server_rejects_arguments_outside_the_schema PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestPortfolioWorkflow::test_read_only_profile_refuses_edits_and_keeps_saved_data PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestPortfolioWorkflow::test_writable_profile_saves_an_edit_with_the_current_revision PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestPortfolioWorkflow::test_stale_revision_is_refused_without_overwriting PASSED
cli_anything/budget_terminal/tests/test_full_e2e.py::TestRepl::test_several_commands_continue_after_a_recoverable_error PASSED
============================= 49 passed in 16.76s ==============================
```

**Summary**: 49 passed (37 unit, 12 end-to-end), 100% pass rate, about 17 s.

## Coverage notes


- The portfolio fixture uses the app's real bridge, dispatcher, write journal
  and portfolio store, but not the full `createServiceRoutes` registry or the
  desktop's automatic backup wrapper. Every other route fails closed.
- Native approval prompts (`requireApproval: true`) need the Electron window
  and are not exercised.
- Screenshot capture needs Electron and is covered only by the image-block
  formatting unit test.
- Market data tools are not called, because they would reach live providers.
