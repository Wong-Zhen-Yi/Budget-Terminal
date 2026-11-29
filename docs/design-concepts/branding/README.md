# Budget Terminal logo

**Prompt Candle is the selected Budget Terminal identity.** A blue terminal prompt (`>`) is followed by three rising candlesticks. The last candle is drawn as a solid green block, so it reads as the cursor: the newest bar is where you type. The wordmark sets `budget` in primary text and `terminal` in the blue accent, in Cascadia Mono SemiBold.

Every colour comes from the locked palette in `apps/desktop/src/styles/theme.css`:

| Element | Token | Value |
| --- | --- | --- |
| Icon tile / border | `--color-surface` / `--color-border` | `#0d1420` / `#1e2b3f` |
| Prompt and `terminal` | `--color-accent-hover` | `#3b82e8` |
| First candle | `--color-text-muted` | `#7d8ea6` |
| Second candle and `budget` | `--color-text` | `#d5dee9` |
| Cursor candle | `--color-up` | `#26c281` |
| Banner background | `--color-bg` | `#080b12` |

## Files

The vector masters live in this folder:

- `budget-terminal-mark.svg` is the square app icon on a rounded tile, on a 512 grid.
- `budget-terminal-wordmark.svg` is the tight horizontal lockup on a transparent background, used in the title bar.
- `budget-terminal-banner.svg` is the same lockup padded on the navy background, so the README banner reads on light and dark pages.

The wordmark glyphs are outlined paths from Cascadia Mono (SIL Open Font License), so the SVGs render the same without the font installed.

Run `node scripts/export-branding.cjs` from the repository root to regenerate the raster files. The script renders each size directly from the SVG with Electron's Chromium, so the small icon sizes stay sharp:

- `apps/desktop/resources/budget-terminal-icon.png`: 512px app icon (window, macOS dock, Linux launcher, favicon, phone home screen)
- `apps/desktop/resources/budget-terminal-icon.ico`: Windows icon with 16, 24, 32, 48, 64, 128 and 256px frames (window, Start Menu, notifications)
- `apps/desktop/resources/budget-terminal-wordmark.png`: title-bar wordmark
- `docs/assets/budget-terminal-banner.png`: repository README banner

Windows Start Menu registration updates the next time the app opens. Existing Linux menu entries update with `npm run setup:linux`.

## Earlier concepts

The Fold bird (`budget-terminal-option-7-fold.png`), `budget-terminal-logo.png` and the other numbered options are retired concepts, kept for reference. Their image-generation prompts are in [logo options](logo-options.md), [code candles](logo-options-code-candles.md) and the two [venture direction](venture-logo-directions.md) [sets](venture-logo-directions-2.md).
