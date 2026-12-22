# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project overview

Markdown-OS is a local-first WYSIWYG markdown editor. One TypeScript app runs in three places:

- **CLI** (`markdown-os open <path>`): a Rust server (`crates/cli`) serves the app and the files of a folder or a single file.
- **Web** (`/app/` on the site): the same app keeps files in IndexedDB.
- **Desktop** (`apps/desktop`, Tauri): stage 2, not finished.

The editor never rewrites what the user did not touch: saved bytes equal the original bytes outside edited blocks (line endings, BOM, list markers, escapes, front matter).

## Layout

| Path | What |
| --- | --- |
| `packages/editor` | ProseMirror editor and the markdown engine (`src/markdown`, markdown-it based, keeps source slices). Public API in `src/types.ts`. |
| `packages/app` | Preact + signals shell: tree, tabs, toolbar, find, TOC, themes, dialogs, autosave. `src/platform/{web,cli}.ts` implement `Platform` (`src/platform/types.ts`); `#platform` resolves to one per build mode. |
| `crates/core` | Workspace access: path checks, listing, atomic writes, watcher, images. |
| `crates/cli` | `markdown-os` binary (axum). `build.rs` embeds `packages/app/dist/cli`, so build the bundle first. |
| `apps/site`, `apps/desktop` | Landing site and desktop shell. |
| `e2e` | Playwright end-to-end tests (`playwright.config.ts` at the root). |
| `bench` | Benchmarks and v1/v2 medians (`bench/results/v1.json`, `v2.json`). |

## Commands

```bash
pnpm check                      # biome + tsc
pnpm test:unit                  # vitest, node
pnpm test:browser               # vitest browser mode, Chromium + WebKit
pnpm test:e2e                   # Playwright: web build (Chromium, WebKit) and the real CLI binary
pnpm --filter @markdown-os/app build:web   # dist/web, served under /app/
pnpm --filter @markdown-os/app build:cli   # dist/cli, embedded by crates/cli
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --workspace
cargo run -p markdown-os -- open ./notes      # set BROWSER=true to skip opening a browser
```

`pnpm test:e2e --project='web/*'` or `--project=cli` runs one side. The `cli` project builds the bundle and the binary first.

## Rules that matter

- Never run Biome or any formatter on `packages/editor/test/corpus`: those fixtures are byte-exact.
- Round-trip fidelity is the core promise. A change to the engine or serializer needs a corpus or round-trip test that compares bytes.
- Autosave goes through `Workspace` (`packages/app/src/state/workspace.ts`); conflicts with the disk are asked once (`askingAboutDisk`).
- UI strings are English, without em dashes.
- Strict TypeScript, Biome formatting, small modules, comments only for what code cannot say.
