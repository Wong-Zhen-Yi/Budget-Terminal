# Security Policy

## Supported versions

Security fixes land on the published `main` branch and ship in the next tagged
release when practical. Packaged users should prefer the latest tagged release
(`v*`) on [GitHub Releases](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases).
The rolling `latest-build` prerelease tracks `main` and may change without a
version bump.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security problems.

Prefer one of:

1. [GitHub Private Vulnerability Reporting](https://github.com/Wong-Zhen-Yi/Budget-Terminal/security/advisories/new)
   on this repository (enabled for maintainers and reporters), or
2. Email the maintainer through the address listed on the
   [GitHub profile](https://github.com/Wong-Zhen-Yi) if private reporting is
   unavailable.

Include: OS, install path (packaged Windows/Linux vs source checkout), app
version or commit, steps to reproduce, and impact. Do **not** attach real
portfolios, API keys, browser profiles, Agent history, or OAuth tokens.

## Scope

In scope: the desktop app, launchers, packaged installers/AppImage, local MCP
adapter shipped from this repo, and the optional Convex cloud sync backend that
this project operates.

Out of scope: third-party market-data providers, the user's signed-in Codex or
Claude Code CLIs, Tailscale itself, and OS/browser vulnerabilities unrelated to
Budget Terminal.

## Safe Harbor

Good-faith reports that follow this policy and avoid privacy harm (no access to
other users' data, no destruction of data) will not be treated as abuse.
