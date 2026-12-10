# 0005 Every implemented page preloads at startup through a warm task

- Status: Accepted
- Where: `src/api/reads.ts`, `src/api/prefetch.ts` (`buildTasks`), `src/api/startupScheduler.ts`, AGENTS.md "Startup Page Readiness";
  enforced by `probe:reads`, `probe:page-registry`, `probe:loading`, `probe:readiness-ui`

## Decision
Startup loads every implemented page, visited or not. Each page that needs provider data has a
warm task in `buildTasks`; the task and the page's query hook both use the read's one definition in
`src/api/reads.ts`, so the first visit paints from cache with no request. Settings shows startup progress and failures. A page with no
warm task is reported ready as "Local or shared initial state", so a missing task is silent
unless `probe:page-registry` catches it; the few pages that legitimately have none are listed
there with a reason. Settings rows that read system state (for example Launch on startup) need a
warm task too, or their first visit makes a request.

## Why
The user wants instant page switches after launch, on every page, not just favourites or recent
pages.
