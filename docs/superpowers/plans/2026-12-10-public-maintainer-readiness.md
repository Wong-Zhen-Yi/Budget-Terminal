# Public Maintainer Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Budget Terminal trustworthy and supportable for public users by shipping vulnerability reporting, issue templates, clear stable-vs-rolling install messaging, product expectations, and a finished production cloud-sync acceptance checklist.

**Architecture:** Mostly documentation and GitHub repository configuration layered on existing install, privacy, packaging, and Convex sync systems. No new app features. Stable channel remains tagged GitHub Releases (`v*`); rolling channel remains the `latest-build` prerelease. Privacy policy stays the published text in `docs/database.md#privacy-retention-and-support`. Production cloud acceptance is operator-run against the existing Convex production deployment and probes already documented in `docs/convex-sync.md` / `docs/production-release.md`.

**Tech Stack:** GitHub (Issues templates, Security Advisories), Markdown docs (`README.md`, `docs/install.md`, `docs/packaging.md`, `docs/updates.md`, `docs/production-release.md`, `SECURITY.md`), static site (`site/index.html` + `site/assemble.sh`), existing npm probes (`probe:auth-acceptance`, `check:production`, `probe:agent-privacy`, `probe:launcher`).

## Global Constraints

- Windows and Linux stay 1:1; do not add platform-only user messaging.
- Do not describe cloud sync as end-to-end encrypted.
- Do not describe unsigned packages as signed installers.
- Prefer tagged `v*` releases for end-user download CTAs; keep `latest-build` clearly rolling/pre-release.
- Keep credentials, personal financial records, browser profiles, Agent history, and generated bundles out of commits.
- Every repository change updates both double-click launchers via `npm run launcher-note -- "The shared build ..."`.
- Do not restore global diagnostics banners or add in-page Refresh buttons.
- Production OAuth secrets and Convex deploy keys stay in secure input / deployment env only — never in source or plan commits.

## File Structure

| Path | Responsibility |
| --- | --- |
| `SECURITY.md` | Public vulnerability reporting policy and scope |
| `.github/ISSUE_TEMPLATE/bug_report.yml` | Structured bug reports for packaged/source users |
| `.github/ISSUE_TEMPLATE/config.yml` | Issue chooser links (docs, discussions optional) |
| `README.md` | User-facing expectations, support entry, stable download wording |
| `docs/install.md` | Stable vs rolling install channel explanation |
| `docs/packaging.md` | Maintainer note: which channel users should prefer |
| `docs/updates.md` | User-facing channel distinction (stable tag vs latest-build) |
| `docs/production-release.md` | Operator acceptance checklist status updates |
| `docs/maintainer-support.md` | Short maintainer runbook for triage and release notes |
| `site/index.html` | Landing-page expectations + stable-channel download clarity |
| `launchers/windows/Launch Budget Terminal.cmd` | Required one-line change note |
| `launchers/linux/Launch Budget Terminal.sh` | Required one-line change note |

---

### Task 1: Add SECURITY.md and enable private vulnerability reporting

**Files:**
- Create: `SECURITY.md`
- Modify: `README.md` (Documentation / Contributing section — one Security link)
- Test: `gh api repos/Wong-Zhen-Yi/Budget-Terminal/contents/SECURITY.md` after push; GitHub Settings → Code security

**Interfaces:**
- Consumes: none
- Produces: public vulnerability contact path used by Task 5 support runbook

- [ ] **Step 1: Create `SECURITY.md` at the repository root**

```markdown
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
```

- [ ] **Step 2: Link Security from `README.md` Documentation list**

Add after the existing Documentation bullets (near the User guide line):

```markdown
- [Security policy](SECURITY.md) — how to report vulnerabilities privately
```

- [ ] **Step 3: Enable private vulnerability reporting on the GitHub repo**

In the GitHub UI: **Settings → Code security → Private vulnerability reporting → Enable**.

Or with API (requires admin):

```bash
gh api -X PATCH repos/Wong-Zhen-Yi/Budget-Terminal \
  -f private_vulnerability_reporting_enabled=true
```

Expected: command succeeds or the Settings toggle shows Enabled.

- [ ] **Step 4: Verify the file is present and linked**

```bash
test -f SECURITY.md
rg -n 'SECURITY\.md' README.md
```

Expected: file exists; README contains the Security policy link.

- [ ] **Step 5: Commit**

```bash
npm run launcher-note -- "The shared build documents private vulnerability reporting for public users."
git add SECURITY.md README.md launchers/windows/Launch\ Budget\ Terminal.cmd launchers/linux/Launch\ Budget\ Terminal.sh
git commit -m "$(cat <<'EOF'
Document private vulnerability reporting for public users.

EOF
)"
```

---

### Task 2: Add bug-report issue template and chooser config

**Files:**
- Create: `.github/ISSUE_TEMPLATE/bug_report.yml`
- Create: `.github/ISSUE_TEMPLATE/config.yml`
- Modify: `README.md` Contributing paragraph (point at the template fields)
- Test: open `https://github.com/Wong-Zhen-Yi/Budget-Terminal/issues/new/choose` after push

**Interfaces:**
- Consumes: triage labels already present (`needs-triage`, `needs-info`, `bug`)
- Produces: structured issue body fields referenced by Task 5 runbook

- [ ] **Step 1: Create `.github/ISSUE_TEMPLATE/bug_report.yml`**

```yaml
name: Bug report
description: Something broken in the packaged app or a source checkout
title: '[bug] '
labels: ['bug', 'needs-triage']
body:
  - type: markdown
    attributes:
      value: |
        Thanks for reporting a problem. Do **not** paste API keys, OAuth tokens,
        real portfolio values, browser profiles, or Agent history.
        Security issues: use [SECURITY.md](../SECURITY.md) instead.
  - type: dropdown
    id: install_path
    attributes:
      label: Install path
      options:
        - Packaged Windows (Setup.exe)
        - Packaged Linux (AppImage)
        - Source checkout / double-click launcher / btd
        - Other
    validations:
      required: true
  - type: input
    id: os
    attributes:
      label: OS
      description: Example — Windows 11 23H2, Ubuntu 24.04, Steam Deck
      placeholder: Windows 11
    validations:
      required: true
  - type: input
    id: version
    attributes:
      label: Version or commit
      description: Tagged release (e.g. v0.1.0), latest-build, or `git rev-parse --short HEAD`
      placeholder: v0.1.0
    validations:
      required: true
  - type: textarea
    id: steps
    attributes:
      label: Steps to reproduce
      placeholder: |
        1.
        2.
        3.
    validations:
      required: true
  - type: textarea
    id: expected
    attributes:
      label: Expected behavior
    validations:
      required: true
  - type: textarea
    id: actual
    attributes:
      label: Actual behavior
    validations:
      required: true
  - type: textarea
    id: extras
    attributes:
      label: Extra context (optional)
      description: Settings → Cloud sync status text (no tokens), relevant errors, whether demo profile (`btd -Demo`) was used.
```

- [ ] **Step 2: Create `.github/ISSUE_TEMPLATE/config.yml`**

```yaml
blank_issues_enabled: false
contact_links:
  - name: Install and launch guide
    url: https://github.com/Wong-Zhen-Yi/Budget-Terminal/blob/main/docs/install.md
    about: Packaged install, launchers, updates, demo mode, platform notes
  - name: User guide
    url: https://github.com/Wong-Zhen-Yi/Budget-Terminal/blob/main/docs/user-guide.md
    about: Startup, backups, cloud sync privacy and retention
  - name: Security vulnerability
    url: https://github.com/Wong-Zhen-Yi/Budget-Terminal/security/advisories/new
    about: Report a security issue privately (do not file a public issue)
```

- [ ] **Step 3: Tighten the README Contributing paragraph**

Replace the current Contributing body (keep the star ask) so reporters know the template fields:

```markdown
## Contributing

If Budget Terminal is useful, please
[⭐ star the repository](https://github.com/Wong-Zhen-Yi/Budget-Terminal).

[Bug reports](https://github.com/Wong-Zhen-Yi/Budget-Terminal/issues/new/choose)
are welcome. Use the bug template (OS, install path, version, steps). For code
changes, follow [AGENTS.md](AGENTS.md) and run:

```bash
npm run typecheck
npm run probe:charts -- --offline
```

Keep credentials, personal financial records, browser profiles, Agent history, and
generated bundles out of commits. Security issues: see [SECURITY.md](SECURITY.md).
```

- [ ] **Step 4: Verify templates parse as YAML**

```bash
python3 -c "import pathlib,yaml; yaml.safe_load(pathlib.Path('.github/ISSUE_TEMPLATE/bug_report.yml').read_text()); yaml.safe_load(pathlib.Path('.github/ISSUE_TEMPLATE/config.yml').read_text()); print('ok')"
```

Expected: `ok` (if PyYAML missing, use `node -e` with a YAML parser already in the repo, or `ruby -ryaml -e 'YAML.load_file(...)'`).

- [ ] **Step 5: Commit**

```bash
npm run launcher-note -- "The shared build adds a structured bug-report issue template for public users."
git add .github/ISSUE_TEMPLATE/bug_report.yml .github/ISSUE_TEMPLATE/config.yml README.md launchers/windows/Launch\ Budget\ Terminal.cmd launchers/linux/Launch\ Budget\ Terminal.sh
git commit -m "$(cat <<'EOF'
Add structured bug-report issue templates for public users.

EOF
)"
```

---

### Task 3: Clarify stable vs rolling install channels for users

**Files:**
- Modify: `README.md` Quick start packaged-install bullets
- Modify: `docs/install.md` Packaged install section (after the v0.1.0 intro)
- Modify: `docs/packaging.md` Publish cadence (add “User channel preference”)
- Modify: `docs/updates.md` Packaged channel intro (one short channel table note)
- Modify: `site/index.html` download section and footer note
- Test: visual read of README + `bash site/assemble.sh` then open `_site/index.html`

**Interfaces:**
- Consumes: existing release assets `Budget-Terminal-Setup.exe`, `Budget-Terminal.AppImage`, tags `v*` and prerelease `latest-build`
- Produces: consistent “prefer tagged release” wording for Task 5 runbook

- [ ] **Step 1: Add a channel note under README Quick start → Packaged install**

Insert immediately after the `### Packaged install (no Node.js or Git)` heading:

```markdown
Prefer a **tagged release** (`v0.1.0` and later) from
[Releases](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases) for day-to-day use.
The `latest-build` prerelease tracks every `main` push and can change without a
version bump — use it only when you want the newest build.
```

Keep the existing Windows/Linux download links pointing at `/releases/latest/download/...` **only if** GitHub `latest` resolves to the newest *stable* tag. If `latest` ever points at `latest-build`, change CTA URLs to the explicit tag asset URLs instead (verify with `gh release view --json isLatest,isPrerelease,tagName`).

- [ ] **Step 2: Mirror the same note in `docs/install.md`**

Replace the sentence that only mentions v0.1.0 with:

```markdown
Packaged builds ship on
[GitHub Releases](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases).

- **Stable:** version tags (`v0.1.0`, …). Prefer these for normal use.
- **Rolling:** the `latest-build` prerelease, refreshed on every `main` push.
  Useful for trying the tip of `main`; not a versioned support target.

Windows installers are **not code-signed** yet. SmartScreen may show an
unrecognized-app warning — choose **More info**, then **Run anyway**.
```

- [ ] **Step 3: Add “User channel preference” under `docs/packaging.md` Publish cadence**

```markdown
### User channel preference

Point end users at **tagged** releases. Keep `latest-build` labeled as a
prerelease in GitHub so it does not become the repository’s “Latest” release.
Release notes for tags should say what changed for users; `latest-build` notes
can stay short (“rolling build of `<sha>`”).
```

- [ ] **Step 4: Add one sentence to `docs/updates.md` Packaged channel section**

After the first packaged-channel paragraph:

```markdown
Packaged auto-update follows the release manifest for the build’s channel.
Tagged installs should stay on the stable manifest; rolling `latest-build`
installs follow the latest-channel manifest.
```

- [ ] **Step 5: Clarify site download copy in `site/index.html`**

Near the existing SmartScreen paragraph (~line 192) and the footer disclaimer (~line 226), ensure these two ideas appear in plain language:

1. Prefer the latest **tagged** release for normal use; `latest-build` is rolling.
2. Keep the existing line: market figures are not investment advice.

Example addition under the Windows SmartScreen paragraph:

```html
<p>Prefer a tagged release for day-to-day use. The <code>latest-build</code> prerelease tracks every main-branch push.</p>
```

- [ ] **Step 6: Assemble the site and spot-check**

```bash
bash site/assemble.sh
rg -n 'tagged release|latest-build|investment advice' _site/index.html README.md docs/install.md
gh release list --limit 5
```

Expected: wording present; `v0.1.0` (or newer tag) is Latest/stable and `latest-build` remains Pre-release.

- [ ] **Step 7: Commit**

```bash
npm run launcher-note -- "The shared build clarifies stable tagged releases versus rolling latest-build for users."
git add README.md docs/install.md docs/packaging.md docs/updates.md site/index.html launchers/windows/Launch\ Budget\ Terminal.cmd launchers/linux/Launch\ Budget\ Terminal.sh
git commit -m "$(cat <<'EOF'
Clarify stable tagged releases versus rolling latest-build.

EOF
)"
```

---

### Task 4: Publish product expectations on README and site

**Files:**
- Modify: `README.md` (short “What this is / is not” after the intro table or before Quick start)
- Modify: `site/index.html` (reuse/extend the existing footer disclaimer)
- Test: read-through only; no app probe required

**Interfaces:**
- Consumes: existing footer line in `site/index.html` about investment advice
- Produces: expectations text linked from Task 5 runbook

- [ ] **Step 1: Add an expectations block to `README.md`**

Place after the “One workspace…” feature table and before Screenshots:

```markdown
## What to expect

Budget Terminal is a **personal research and records workspace**, not a broker
and not investment advice. Market panels use public providers and may be delayed,
incomplete, or temporarily unavailable.

- **Supported installs:** Windows and Linux packaged builds, plus source launchers
  on Windows, Linux, and macOS (macOS from checkout).
- **Optional features:** Tailscale [mobile access](docs/mobile-access.md), local
  [MCP](docs/local-mcp.md), Agents on *your* CLI sign-in, and opt-in
  [Google cloud sync](docs/database.md#privacy-retention-and-support).
- **Your data:** financial records stay on device by default. Cloud sync is
  whole-snapshot, not end-to-end encrypted — see the privacy section before enabling it.
```

- [ ] **Step 2: Expand the site footer disclaimer in `site/index.html`**

Replace or extend the existing “not investment advice” line so it also states personal-research / not a broker, and points at privacy:

```html
<p>
  Budget Terminal is a personal research and records workspace, not a broker and
  not investment advice. Market figures come from public providers and may be
  delayed or incomplete. Optional cloud sync is not end-to-end encrypted —
  see the
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/blob/main/docs/database.md#privacy-retention-and-support">privacy policy</a>.
</p>
```

- [ ] **Step 3: Verify**

```bash
rg -n 'not a broker|not investment advice|not end-to-end encrypted' README.md site/index.html
bash site/assemble.sh
```

Expected: all three phrases present in source; assembled `_site/index.html` contains the footer text.

- [ ] **Step 4: Commit**

```bash
npm run launcher-note -- "The shared build states product expectations and privacy limits for public users."
git add README.md site/index.html launchers/windows/Launch\ Budget\ Terminal.cmd launchers/linux/Launch\ Budget\ Terminal.sh
git commit -m "$(cat <<'EOF'
State product expectations and privacy limits for public users.

EOF
)"
```

---

### Task 5: Add a short maintainer support runbook

**Files:**
- Create: `docs/maintainer-support.md`
- Modify: `README.md` Documentation list (one link)
- Modify: `docs/agents/issue-tracker.md` (one line pointing maintainers at the runbook)
- Test: markdown link check with `rg`

**Interfaces:**
- Consumes: Task 1 SECURITY.md, Task 2 issue template fields, Task 3 channel wording, triage labels in `docs/agents/triage-labels.md`
- Produces: single checklist maintainers follow when users file issues or a tag ships

- [ ] **Step 1: Create `docs/maintainer-support.md`**

```markdown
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
```

- [ ] **Step 2: Link it from README Documentation and issue-tracker docs**

README:

```markdown
- [Maintainer support](docs/maintainer-support.md) — triage, channels, release notes
```

At the top of `docs/agents/issue-tracker.md` after the first paragraph:

```markdown
Public-user triage and release-note expectations:
[maintainer-support.md](../maintainer-support.md).
```

- [ ] **Step 3: Verify links**

```bash
test -f docs/maintainer-support.md
rg -n 'maintainer-support' README.md docs/agents/issue-tracker.md
```

- [ ] **Step 4: Commit**

```bash
npm run launcher-note -- "The shared build adds a maintainer support runbook for public-user triage."
git add docs/maintainer-support.md README.md docs/agents/issue-tracker.md launchers/windows/Launch\ Budget\ Terminal.cmd launchers/linux/Launch\ Budget\ Terminal.sh
git commit -m "$(cat <<'EOF'
Add maintainer support runbook for public-user triage.

EOF
)"
```

---

### Task 6: Finish production cloud-sync acceptance (operator)

**Files:**
- Modify: `docs/production-release.md` Public rollout acceptance table (status column only)
- Optional note in `docs/maintainer-support.md` if any user-visible caveat changes
- Test: live probes against production (requires operator secrets; not CI)

**Interfaces:**
- Consumes: production Convex deployment, Google OAuth client for production, commands in `docs/convex-sync.md`
- Produces: updated acceptance table so README/site cloud claims stay honest

- [ ] **Step 1: Confirm production preflight without printing secrets**

```bash
npm run check:production
```

Expected: protocol / Google-only configuration / discovery / public-key validation pass. If it fails, fix production env before continuing — do not commit secrets.

- [ ] **Step 2: Complete one controlled production Google sign-in in a real browser**

Follow [docs/convex-sync.md](../../docs/convex-sync.md) production Google setup. Use a throwaway Google test user. Confirm Settings → Cloud sync reaches a signed-in state on the **production** endpoint (`apps/desktop/config/cloud-sync.json` production URL).

- [ ] **Step 3: Run two-device acceptance against production**

```bash
npm run probe:auth-acceptance
```

(Use the production-targeted invocation documented in `docs/convex-sync.md` / `docs/production-release.md` if a URL flag is required.)

Expected: two temporary devices restore the same live snapshot; revocation denies one session while the other remains valid; cleanup removes the probe temp directory.

Offline dry-run first if needed:

```bash
npm run probe:auth-acceptance -- --offline
```

- [ ] **Step 4: Schedule or confirm Convex platform backups and budget alerts**

In the Convex dashboard for the **production** deployment: confirm automated backups (or an export schedule) and set a spend/budget alert. Record the date confirmed in the acceptance table note — not the backup contents.

- [ ] **Step 5: Update the Public rollout acceptance table in `docs/production-release.md`**

Flip only the rows you actually completed to `Done`, for example:

| Item | Status |
| --- | --- |
| Controlled **production** Google sign-in (real browser) | Done — \<date\> |
| Two accounts / two devices on **production** | Done — `probe:auth-acceptance` \<date\> |
| Representative load / cost measurement and Convex budget alerts | Done or still Open |
| Platform backups of the production deployment on a schedule | Done or still Open |

Leave deferred designs (E2E encryption, per-record sync, edge gateway) unchanged.

- [ ] **Step 6: Privacy regression check**

```bash
npm run probe:agent-privacy
```

Expected: PASS (no private agent/browser paths introduced by doc edits).

- [ ] **Step 7: Commit doc status only**

```bash
npm run launcher-note -- "The shared build records completed production cloud-sync acceptance checks."
git add docs/production-release.md docs/maintainer-support.md launchers/windows/Launch\ Budget\ Terminal.cmd launchers/linux/Launch\ Budget\ Terminal.sh
git commit -m "$(cat <<'EOF'
Record completed production cloud-sync acceptance checks.

EOF
)"
```

---

### Task 7: Final verify and public checklist

**Files:**
- No new feature files; touch launchers only if a note was missed
- Test: docs presence + offline probes that guard privacy/launcher contracts

**Interfaces:**
- Consumes: outputs of Tasks 1–6
- Produces: ready-to-merge public maintainer readiness change set

- [ ] **Step 1: Confirm required artifacts exist**

```bash
test -f SECURITY.md
test -f .github/ISSUE_TEMPLATE/bug_report.yml
test -f .github/ISSUE_TEMPLATE/config.yml
test -f docs/maintainer-support.md
rg -n 'tagged release|latest-build' README.md docs/install.md
rg -n 'not a broker|SECURITY\.md|maintainer-support' README.md
```

Expected: all `test` and `rg` commands succeed.

- [ ] **Step 2: Run offline verification**

```bash
npm run typecheck
npm run probe:launcher
npm run probe:agent-privacy
npm run verify -- --list
```

Expected: typecheck and both probes pass; `verify --list` includes privacy/launcher when those paths changed.

- [ ] **Step 3: Confirm GitHub release channel hygiene**

```bash
gh release list --limit 5
```

Expected: newest stable tag is Latest (non-prerelease); `latest-build` is Pre-release.

- [ ] **Step 4: Confirm private vulnerability reporting still enabled**

GitHub **Settings → Code security → Private vulnerability reporting** = on.

- [ ] **Step 5: Final commit only if Step 1–2 left dirty files**

```bash
git status
# if launcher notes or doc nits remain:
npm run launcher-note -- "The shared build finishes public maintainer readiness docs and support surfaces."
git add -A
git status
git commit -m "$(cat <<'EOF'
Finish public maintainer readiness docs and support surfaces.

EOF
)"
```

Only stage files from this plan; leave unrelated parallel-session edits alone.

---

## Deferred (out of this plan)

- Purchase and wire a Windows Authenticode cert (`WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`) — cost/operator decision; docs already describe unsigned default.
- Enable GitHub Discussions — optional; issue `config.yml` can gain a Discussions link later.
- Productized in-app delete-account flow — already deferred in `docs/database.md`.
- E2E encryption / per-record sync / edge gateway — deferred designs, not bugs.

## Self-review

1. **Spec coverage:** vulnerability reporting → Task 1; issue templates → Task 2; stable vs rolling → Task 3; expectations/disclaimer → Task 4; support process → Task 5; production sync acceptance → Task 6; end-to-end verify → Task 7. Signing cert and Discussions explicitly deferred.
2. **Placeholder scan:** no TBD/TODO steps; operator Task 6 uses concrete commands and table updates.
3. **Consistency:** channel language is “tagged / stable `v*`” vs “rolling `latest-build` prerelease” everywhere; privacy “not end-to-end encrypted” matches `docs/database.md`.
