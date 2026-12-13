# Contributing to Budget Terminal

Thanks for taking an interest. Budget Terminal is a local-first desktop
workspace for market research, portfolio tracking, and personal finance.
Bug reports, feature ideas, documentation fixes, and code changes are all
welcome.

## Ways to help

- **Report a bug** using the bug report template. Include your OS, install
  path (packaged build or source), app version, and steps to reproduce.
- **Suggest a feature** using the feature request template. Describe the
  workflow you are trying to complete, not just the button you want.
- **Ask a question or share your setup** in
  [Discussions](https://github.com/Wong-Zhen-Yi/Budget-Terminal/discussions).
- **Pick up a small task** labelled
  [`good first issue`](https://github.com/Wong-Zhen-Yi/Budget-Terminal/labels/good%20first%20issue)
  or [`help wanted`](https://github.com/Wong-Zhen-Yi/Budget-Terminal/labels/help%20wanted).

## Before you start coding

- For anything larger than a small fix, open an issue or discussion first so
  we can agree on the approach before you invest time.
- Read [AGENTS.md](AGENTS.md) for the project's working conventions and
  [docs/development.md](docs/development.md) for architecture and verification.
- Budget Terminal is a research and records workspace, not a broker and not
  investment advice. Changes should keep that boundary clear.

## Development checks

Run these before opening a pull request:

```bash
npm run typecheck
npm run probe:charts -- --offline
```

## Ground rules

- Keep credentials, personal financial records, browser profiles, Agent
  history, and generated bundles out of commits, issues, and screenshots.
  Use the checked-in demo data for examples.
- Financial records stay on device by default. Changes that move user data
  off device need explicit opt-in and a privacy note in the relevant docs.
- Security issues do not belong in public issues. See
  [SECURITY.md](SECURITY.md) for private reporting.

## Pull requests

- Keep each pull request focused on one change.
- Explain what changed, why, and how you verified it.
- Update the relevant docs in `docs/` when behaviour or setup changes.
