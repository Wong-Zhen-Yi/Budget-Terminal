# Native GPUI preview

Rust owns the GPUI desktop window, the archive importer, the native market cache and local finance, article and Dictionary records. The app starts preparing its local data as soon as the window is created. Settings presents import and startup details. The preview uses its own platform data folder and does not host Electron, phone or MCP services.

- `src/backup.rs` validates the preview's projection of an Electron export and retains its exact bytes in a single immutable archive.
- `src/dictionary.rs` reads the existing shared dictionary catalog at build time and indexes it at launch.
- `src/market.rs` handles Yahoo scheduling, validation, and SQLite retention. `helper/yahoo.mjs` uses the existing Yahoo dependency over private standard I/O.
- `src/finance.rs` reads the archived book and writes edits to balances, bills and goals to an independent native file. It preserves raw unedited fields.
- `src/articles_store.rs` and `src/articles_view.rs` drive the native article library and local drafts.
- `src/dictionary_state.rs` stores local bookmarks, history and reading position.
- `src/ui.rs`, `src/finance_view.rs`, and `src/chart*.rs` render native views using the locked desktop palette.
- `trials/lean/` contains the candle bounds theorem and the Rust/Lean ABI probe. It is built by `scripts/probe-gpui-lean.sh` independently of the preview.

See the [rebuild plan](../../docs/gpui-rebuild.md) for launch, verification and release gates.
