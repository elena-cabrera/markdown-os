# Markdown-OS

[![CI](https://github.com/elena-cabrera/markdown-os/actions/workflows/ci.yml/badge.svg)](https://github.com/elena-cabrera/markdown-os/actions/workflows/ci.yml)
[![PyPI version](https://img.shields.io/pypi/v/markdown-os)](https://pypi.org/project/markdown-os/)

A fast, local-first WYSIWYG markdown editor for macOS, Windows and the web. You edit the
rendered document (headings, tables, task lists, code with highlighting, Mermaid diagrams, math,
images, front matter) and the file on disk stays yours: saving rewrites only the blocks you
changed, byte for byte the same everywhere else.

It opens a single file or a whole folder, with a file tree, tabs, an outline, find, focus mode,
themes, autosave and PDF export.

## Download

| | |
|---|---|
| macOS 11 or later, Apple silicon or Intel | [markdown-os-macos-universal.dmg](https://markdown-os.elenacabrera.xyz/download/mac) |
| Windows 10 or 11, 64-bit | [markdown-os-windows-x64-setup.exe](https://markdown-os.elenacabrera.xyz/download/windows) |

Every release, with checksums (`SHA256SUMS`), is on the
[downloads page](https://markdown-os.elenacabrera.xyz/downloads) and on
[GitHub Releases](https://github.com/elena-cabrera/markdown-os/releases). The app tells you when a
new version is out; it does not update itself.

### First launch

The installers are not signed by Apple or Microsoft yet, so each system asks once before the
first launch.

**macOS.** Open the DMG and drag Markdown-OS to Applications, then open it. macOS says it could
not verify the app; click **Done**. Open **System Settings > Privacy & Security**, find
"Markdown-OS was blocked" under Security, click **Open Anyway**, confirm with Touch ID or your
password, and click **Open**. From then on it opens normally. (Right-click > Open no longer
skips this step on current macOS.)

**Windows.** SmartScreen shows "Windows protected your PC": click **More info**, then
**Run anyway**. On a PC with Smart App Control turned on, Windows blocks unsigned apps with no
way to run them; use the web app there. If you had Markdown-OS 1.x, uninstall it first in
Settings > Apps: version 2 installs beside it instead of replacing it.

## In the browser

[markdown-os.elenacabrera.xyz/app](https://markdown-os.elenacabrera.xyz/app/) runs the same
editor with nothing to install. Documents stay in that browser's storage; Import and Download move
files in and out.

## Command line

```bash
pip install markdown-os
# or
uv tool install markdown-os
```

The package contains a native program (no Python code runs) that serves the editor for the
files on your disk, on 127.0.0.1, behind a one-time token:

```bash
markdown-os open ./notes.md     # one file
markdown-os open ./my-notes     # a folder, with the file tree
markdown-os                     # the current folder
markdown-os web                 # the browser-storage editor
markdown-os example [path]      # write a showcase document (--open, --force)
```

The browser opens by itself. If port 8000 is busy, the next free port is used; `--host` and
`--port` change them.

## Speed

Version 2 against 1.3.0 on the same Mac (Apple M5, macOS 26.5), medians of repeated runs from
[`bench/results`](bench/results):

| | 1.3.0 | 2.0.0 |
|---|---|---|
| Open a 100 KB file (web) | 680 ms | 53 ms |
| Open a 1 MB file (web) | 44.9 s | 155 ms |
| Key press to screen in a 1 MB file (web) | 3.8 s | 21 ms |
| JavaScript loaded at start | 5.1 MB | 568 KB |
| Desktop app, launch to a usable window | 5.6 s | 0.38 s |
| Desktop app, memory after launch | 404 MB | 103 MB |
| macOS installer | 122.5 MB | 7.4 MB |

[`bench/adapters/README.md`](bench/adapters/README.md) shows how to reproduce the web rows;
`bench/desktop-bench.mjs` measures the desktop app.

## Development

You need Node 22.12 or later (CI uses 26), [pnpm](https://pnpm.io/installation) at the version
in `package.json`, and Rust (`rust-toolchain.toml` picks the version; install
[rustup](https://rustup.rs)). The desktop app builds with the Xcode Command Line Tools on macOS and
the Visual Studio C++ build tools on Windows.

```bash
pnpm install
pnpm dev                 # the web app with hot reload
pnpm dev:desktop         # the desktop app
pnpm check               # Biome and TypeScript
pnpm test:unit           # unit tests, including the byte-exact round-trip corpus
pnpm test:browser        # editor tests in Chromium and WebKit
pnpm test:e2e            # web build and the real CLI, end to end
pnpm test:desktop        # the desktop app, end to end (macOS)
cargo test --workspace   # Rust
pnpm build:desktop       # installers in target/release/bundle
```

[`docs/architecture.md`](docs/architecture.md) explains how the pieces fit,
[`CLAUDE.md`](CLAUDE.md) has the conventions, and [`docs/releasing.md`](docs/releasing.md)
the CI and release process.

## Licence

[Apache-2.0](LICENSE)
