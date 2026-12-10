# Maintainer support runbook

Short checklist for public-user support. Agent coding rules stay in AGENTS.md.

## First response (issues)

1. Apply or keep `needs-triage` until you have read the report.
2. If OS / install path / version / steps are missing, ask once and set `needs-info`.
3. When actionable: `ready-for-agent` or `ready-for-human` per
   [triage-labels.md](agents/triage-labels.md).
4. Never ask reporters to paste API keys, portfolio CSV dumps, browser cookies,
   or Agent transcripts into the issue.

## What users should install

- Day-to-day: latest **tagged** release (`v*`).
- Tip of `main`: `latest-build` prerelease only.
- Source checkouts update from published `main` via the launcher / Settings.

## Release notes (tagged)

When cutting a `v*` tag, write notes users can act on:

- Install / update steps (link [install.md](install.md))
- Data or sync format changes (link [database.md](database.md) if stores change)
- Known SmartScreen / unsigned-installer note until signing ships
- Security fixes: credit reporters when they want credit; link SECURITY.md

## Security reports

Follow [SECURITY.md](../SECURITY.md). Do not discuss unfixed issues in public
tickets.

## Cloud sync production

Open production acceptance items live in [production-release.md](production-release.md).
Do not tell users production Google sync is fully accepted until that table’s
operator rows are Done.
