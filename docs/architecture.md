# Architecture

Markdown-OS is one editor in three shells: a desktop app (Tauri), a web app (`/app` on the site)
and a CLI that serves the same editor from a local folder.

```
packages/editor   Document model, markdown <-> document, editor view. No app or platform code.
packages/app      The application: tabs, file tree, dialogs, themes, saving. One build per platform.
  src/platform    `Platform` interface and its web (IndexedDB), desktop (Tauri) and cli (HTTP) versions.
crates/core       Workspace on disk: listing, reading, atomic writes, watching, images. No UI, no async runtime.
crates/cli        `markdown-os` command: local HTTP server around crates/core. Published to PyPI and as a binary.
apps/desktop      Tauri shell around crates/core: windows, menus, dialogs, PDF.
site              Landing and downloads pages. Its build also contains the web app under /app.
e2e               Playwright tests against the web build and against the CLI (real files on disk).
bench             Benchmarks. `bench/results/v1.json` holds the numbers of the previous version.
```

## Rules that keep it fast

1. Nothing is proportional to the document on a keystroke. A ProseMirror transaction is the edit; toolbar
   state, outline and save status are derived from the changed range or debounced.
2. The markdown on disk is the author's. The parser records the source of every block, and the
   serializer re-emits it verbatim unless that block changed (`packages/editor/src/markdown`).
3. The entry chunk holds the shell, ProseMirror and the parser. Mermaid, KaTeX, highlight.js languages, DOMPurify
   and the diagram viewer load on first use. The entry size is budgeted in CI.
4. Heavy blocks render when they get close to the viewport, and results are cached by source.
   Off-screen blocks use `content-visibility: auto`.
5. The desktop window is created hidden, receives the launch document inlined in the page, and is shown after its
   first paint. There is no local server and no second process of ours.

## Saving

`packages/app` keeps a session per tab: ProseMirror state, last saved text and the `revision` it was read at.
An edit schedules a save. `writeDoc` compares `revision` with the file on disk and fails with `conflict` when
something else wrote it, so there is no window in which the app can overwrite an external change. Viewing a file never writes it.

External changes arrive as `doc-changed`. A clean session is patched block by block, which keeps the
caret and the undo history. A session with unsaved edits asks the user.

## Trust boundaries

- Rendered markdown is untrusted. HTML goes through DOMPurify, mermaid runs with `securityLevel: "strict"`,
  only `http(s):` and `mailto:` links open, and every shell sets a CSP without `unsafe-eval` or remote scripts.
- `crates/core` resolves every path inside the workspace root and rejects `..`, absolute paths and symlinks that escape.
- The CLI server binds to loopback, checks `Host` and `Origin`, and requires a per-run token.
