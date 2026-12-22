# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project overview

Markdown-OS is a local-first WYSIWYG markdown editor. One TypeScript app runs in three places:

- **CLI** (`markdown-os open <path>`): a Rust server (`crates/cli`) serves the app and the files of a folder or a single file.
- **Web** (`/app/` on the site): the same app keeps files in IndexedDB.
- **Desktop** (`apps/desktop/src-tauri`, Tauri 2): a native shell around `crates/core` with the system webview. No local server: the page talks to Rust over IPC. Universal DMG on macOS, NSIS installer on Windows.

The editor never rewrites what the user did not touch: saved bytes equal the original bytes outside edited blocks (line endings, BOM, list markers, escapes, front matter).

## Layout

| Path | What |
| --- | --- |
| `packages/editor` | ProseMirror editor and the markdown engine (`src/markdown`, markdown-it based, keeps source slices). Public API in `src/types.ts`. |
| `packages/app` | Preact + signals shell: tree, tabs, toolbar, find, TOC, themes, dialogs, autosave. `src/platform/{web,cli,desktop}.ts` implement `Platform` (`src/platform/types.ts`); `#platform` resolves to one per build mode. |
| `crates/core` | Workspace access: path checks, listing, atomic writes, watcher, images. |
| `crates/cli` | `markdown-os` binary (axum). `build.rs` embeds `packages/app/dist/cli`, so build the bundle first. |
| `apps/desktop/src-tauri` | Desktop app (`markdown-os-desktop` crate). The `e2e` feature adds the test hooks `e2e/desktop` drives; release builds never enable it, and CI checks the shipped binary for them. |
| `apps/site` | Landing and downloads pages; its build also holds the web app under `/app`. |
| `e2e` | Playwright end-to-end tests (`playwright.config.ts` at the root) and the desktop smoke suite (`e2e/desktop`). |
| `scripts` | Repository hygiene, version bump, site budgets, release checks (see `docs/releasing.md`). |
| `.github` | CI, release, PyPI publishing and nightly fuzz workflows. |
| `bench` | Benchmarks and v1/v2 medians (`bench/results/v1.json`, `v2.json`). |

## Commands

```bash
pnpm check                      # biome, tsc, repository hygiene
pnpm test:unit                  # vitest, node
pnpm test:browser               # vitest browser mode, Chromium + WebKit
pnpm test:e2e                   # Playwright: web build (Chromium, WebKit) and the real CLI binary
pnpm test:desktop               # desktop app built with its `e2e` hooks, driven end to end (macOS)
pnpm --filter @markdown-os/app build:web   # dist/web, served under /app/
pnpm --filter @markdown-os/app build:cli   # dist/cli, embedded by crates/cli
pnpm dev:desktop                # desktop app against the Vite dev server (identifier com.markdownos.desktop.dev)
pnpm build:desktop              # installers; add --target universal-apple-darwin for the universal DMG
pnpm build:web && pnpm check:site          # site build, size budgets and internal links
pnpm set-version 2.1.0          # the version in every manifest at once (see docs/releasing.md)
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cargo clippy --workspace --all-targets --all-features -- -D warnings   # includes the desktop app
cargo run -p markdown-os -- open ./notes      # set BROWSER=true to skip opening a browser
```

The root `Cargo.toml` sets `default-members` to the core and the CLI, so plain `cargo` commands
skip the desktop app; `--workspace` or `-p markdown-os-desktop` includes it. It needs
`packages/app/dist/desktop` (`pnpm --filter @markdown-os/app build:desktop`) to compile, and on
Linux the WebKitGTK development packages, which is why Linux CI leaves it out.

`pnpm test:e2e --project='web/*'` or `--project=cli` runs one side. The `cli` project builds the bundle and the binary first.

## Rules that matter

- Never run Biome or any formatter on `packages/editor/test/corpus`: those fixtures are byte-exact.
- Round-trip fidelity is the core promise. A change to the engine or serializer needs a corpus or round-trip test that compares bytes.
- Autosave goes through `Workspace` (`packages/app/src/state/workspace.ts`); conflicts with the disk are asked once (`askingAboutDisk`).
- UI strings are English, without em dashes.
- One version for everything: change it with `pnpm set-version`, never by hand in one manifest. `node scripts/check-repo.ts` fails when they differ.
- CI must not depend on timing: gate on sizes or generous ratios, not on milliseconds. Tests named `perf*.test.ts` are excluded from CI.
- The desktop test hooks stay behind the `e2e` Cargo feature.
- Strict TypeScript, Biome formatting, small modules, comments only for what code cannot say.
