---
name: finish-change
description: The end-of-task routine for any Budget Terminal change - verify, fix failing probes, docs and MCP sync, the change note, privacy check and the final report. Use before telling the user a change is done or before committing.
---

# Finishing a change

1. **Other sessions.** `git status`: files you did not touch belong to another session. Leave them out of your verification claims and your commit.
2. **Verify.** `npm run verify` (add `--ui` for visible changes; it builds first). Every failure gets fixed now, including ones that predate your change: stale assertions after an intentional UI change, missing fixtures, real bugs. Before editing an assertion, check with `git log -S` that the behaviour change was intentional. If something cannot be fixed, say so plainly in the report.
3. **Provider changes**: also run the live probe (`npm run probe:<area> -- <SYMBOL>`), and disclose provider failures rather than calling them passes.
4. **MCP** when contracts, services, pages or permissions changed: `npm run build:mcp`, `npm run probe:mcp`, `docs/local-mcp.md`, plugin skill.
5. **Docs**: the relevant `docs/*.md`, README page list, and `docs/adr/` if you made or reversed a decision (edit the record, don't just contradict it).
6. **Change note** (required for every change, docs included): `npm run change-note -- "<What changed>."`. One sentence, user-facing wording. It adds a file under `docs/changes/`; leave the launchers alone unless launching changed.
7. **Privacy** (public repo): no keys, tokens, emails, account IDs, real portfolio values or screenshots of the user's own data. `scripts/check-private-agent-data.cjs` runs on commit, but it only covers Agents data and browser profiles.
8. **Report**: what changed, what you verified (commands and results), what you didn't verify, screenshots by absolute path with "demo data" noted. Ask before committing or pushing unless the user already said to. If committing, keep it to your own files, with a concise imperative subject.
