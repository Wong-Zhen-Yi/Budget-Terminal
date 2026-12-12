---
name: ui-check
description: How to check a visible Budget Terminal change - render the real app at desktop and phone sizes, read the layout report, look at the screenshots and iterate. Use after any UI change, page redesign or layout fix, and when the user asks for a screenshot of a page.
---

# Checking a UI change

1. `npm run build` (renders and UI probes run `apps/desktop/out/`).
2. `npm run render -- <page-id>` renders the page in a throwaway demo profile at 1600x1000, 1280x760 and 960x700. For phone layouts add `--mobile` (320x568, 390x844, 844x390 in the phone preview window). Other sizes: `--sizes 1920x1080,1366x768`. Slow feeds: `--wait 40`.
   - Screenshots and `report.json` land in `apps/desktop/out/renders/<page>[-mobile]-<W>x<H>.png`.
   - The report lists `page-scroll`, `sideways-scroll`, `text-clipped`, `text-cut-by-container`, `control-offscreen` and `control-covered` (a tappable control another element paints over), grouped with counts. Content inside a scrolling table or list, a closed `<details>`, ellipsis or line-clamp truncation, and chart or map marks are not flagged; the pointer is moved out of the window first so hover previews close.
   - If it prints `NOTE asked for ...`, the window manager or the app's minimum size changed the viewport; the label shows what was rendered.
3. **Open the PNGs and look at them** (the Read tool shows images). The scan finds overflow, not bad hierarchy, cramped spacing, empty voids or unreadable charts. AGENTS.md wants one viewport, no voids, balanced spacing, the locked palette.
4. Fix, `npm run build`, render again. Expect two or three rounds for a redesigned page; column widths at 1280 are the usual culprit.
5. Run the page's UI probe (`npm run verify -- --ui` picks it), and the readiness probe if startup or navigation changed.
6. When reporting, show one desktop and (if relevant) one phone screenshot by absolute path, and say they come from demo data.

Notes
- The demo profile loads live public data like `btd -Demo`; it never touches the user's records. Never screenshot the user's real profile.
- For real-feed renders of a single component with cached data, a UI probe fixture is better than editing the demo profile.
- On Linux, agent shells cannot use the GPU. `MESA-LOADER` lines are noise. Hidden windows do not paint, which is why `render` uses a visible window and UI probes use `offscreen: true`.
