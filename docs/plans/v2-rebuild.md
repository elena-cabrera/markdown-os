# Markdown-OS 2.0 rebuild

## Why

Measured on v1.3.0 (Apple M5, macOS 26.5):

| | v1.3.0 | Target |
|---|---|---|
| Installer / installed size | 122.5 MiB / 271 MiB | < 20 MiB / < 40 MiB |
| Launch to usable window | 5.6 s | < 0.5 s |
| Launch into a 100 KB file | 6.3 s | < 0.8 s |
| Memory, idle / 100 KB file open | 402 / 684 MiB | < 150 / < 250 MiB |
| JavaScript loaded at start | 5.09 MB | < 500 KB |
| Open a 100 KB / 1 MB file | 0.68 s / 45 s | < 150 ms / < 1.5 s |
| Main-thread work per keystroke, 100 KB / 1 MB | 60 ms / 910 ms | < 4 ms / < 8 ms |
| Lines rewritten by opening and saving without edits | 29-32 % | 0 |

Launch time is spent unpacking a bundled Python server. Everything else comes from an editor without a document model:
each keystroke converts the whole page back to markdown, twice.

## Decisions

| Area | Decision |
|---|---|
| Desktop shell | Tauri 2 (system webview, Rust). Replaces Electron + PyInstaller. macOS universal DMG, Windows x64 NSIS |
| Editor | ProseMirror with our own markdown-it based parser and serializer that preserve untouched source |
| UI | TypeScript + Preact, one codebase for desktop, web and CLI |
| CLI | Kept, rewritten on the Rust core the desktop app uses. Same commands, still `pip install markdown-os` |
| PDF | Vector output from the system webview instead of page screenshots |
| Site | Static, prebuilt, no client-side GitHub API calls |
| Signing | Ad-hoc on macOS, unsigned on Windows until there are certificates. The downloads page explains the first launch |
| Updates | The Tauri updater, from GitHub releases, signed with the project's own key (no certificate needed). Installed only when the user clicks "Update and restart" |

## Behaviour that differs from v1 on purpose

| Area | v1 | v2 | Why |
|---|---|---|---|
| CLI warning for a non-loopback `--host` | "...exposes your files to the network without authentication." | "Anyone on the network who gets the link can read and change these files." | v2 requires a per-run token, so "without authentication" would be false |
| `?runtime=web` on the CLI page | Forced browser storage | Removed | `markdown-os web` serves the editor with browser storage |
| Code blocks | Edit button and an "Edit code block" modal (Language, Source) | Code is edited in place; the language label opens "Code block language". Copy and Remove are kept | The block is part of the document: undo, find and the caret work inside it |
| PDF on web and CLI | html2pdf screenshots, then "PDF exported" | The browser's print dialog; the status goes back to what it was | Vector output. The dialog does not say whether a PDF was saved |
| Import on the web | File System Access picker, then an `<input>` where it is missing | The `<input>` everywhere | Files are copied into browser storage, so the picker adds nothing: same dialog, one path to test |
| Landing buttons | "Try online" first | The visitor's installer first on macOS and Windows, the web app beside it | The desktop app is the main product; everyone else gets the web app first |
| Theme colours | v1 tokens | v1 tokens, except text below WCAG AA (listed in `packages/app/src/styles/themes.css`) | Readable text in every theme |

## Stages

0. **Foundations.** Monorepo, contracts (`schema.ts`, `types.ts`, `platform/types.ts`), tooling.
1. **Building blocks, in parallel.** Markdown engine · editor view · app shell and web storage · Rust core and CLI · site.
2. **Desktop.** Tauri shell, native menus, file associations, PDF, packaging.
3. **Integration.** End-to-end tests on web, CLI and desktop; CI and release workflows.
4. **Proof.** Benchmarks against v1, parity checklist, adversarial review, fixes.
5. **Delivery.** Pull request, green CI, preview deployment, installers.
