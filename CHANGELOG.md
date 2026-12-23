# Changelog

Each release has a section headed `## <version> (<date>)`. The release workflow publishes the
text of that section as the GitHub release notes, and refuses a tag whose section is missing or
still says "unreleased".

## 2.0.2 (2026-12-23)

- The desktop app finds a new version when it starts and every hour while it is open. It used to
  look once a day and only at the start, so a new version could take a day or more to show.
- The notice of a new version also shows when no file is open. The empty page used to cover it.

## 2.0.1 (2026-12-23)

- Paragraphs fill the page. A file wrapped by hand at a fixed width used to show each of its lines
  on its own, with a gap on the right; now a single newline reads as a space, as on GitHub. The
  file keeps its newlines. Line breaks (two spaces or a backslash at the end of a line, `<br>`,
  Shift+Enter) are shown as before.
- Opening a file no longer leaves the caret of the previous document painted over the new one, at
  the size of its old paragraph.
- Find matches text that goes on in the next line of the file.
- Code blocks are highlighted in more than 180 languages, up from 39.

## 2.0.0 (2026-12-23)

Markdown-OS 2 is a rewrite for speed. The editor, the desktop app and the command line tool are
new; your files, the features and the shortcuts stay the same.

### Faster

- The desktop app is a native Tauri app using the system webview, instead of Electron with a
  bundled Python server. It shows a usable window in about a quarter of a second instead of
  5.6 s, uses less than a quarter of the memory, and the installer is 8.3 MB instead of 122 MB.
- Opening a 1 MB document takes a fraction of a second instead of about 45 seconds, and typing in
  it no longer converts the whole document on every key press.
- The web app loads about an eighth of the JavaScript it used to before you can type.

### Your files are left alone

- Saving writes back exactly the bytes you did not edit: line endings, a byte order mark, list
  markers, escapes, blank lines and front matter are kept. Version 1 reformatted around 30 % of
  the lines of a file that was only opened and saved.
- Viewing a file or switching tabs never writes it.
- When another program changes an open file, a document without unsaved edits is updated in place
  and keeps its caret and undo history; with unsaved edits, you are asked once.

### If you are coming from version 1

- **Code blocks are edited in place.** There is no separate dialog for code anymore: click into
  the block and type.
- **No Python inside.** The desktop app no longer contains a Python server, and
  `pip install markdown-os` (or `uv tool install markdown-os`) now installs a native program. The
  `markdown-os open`, `web` and `example` commands and their options are unchanged.
  `markdown_os.__version__` still works; nothing else is importable from Python.
- **Windows: uninstall the old app by hand.** Version 2 is a different installer and does not
  replace the Electron-based 1.x app. Remove "Markdown-OS" 1.x in Settings > Apps > Installed
  apps, then run `markdown-os-windows-x64-setup.exe`.
- **Updates from the app.** When a new version is out, the app offers **Update and restart**: it
  saves your open documents, installs the new version and reopens where you were. Nothing is
  installed until you click it. This starts with 2.0: to get 2.0 itself, download it once from
  the downloads page.
- **macOS 11 Big Sur or later** is required, on Apple silicon or Intel (one universal app).
  Windows 10 or 11, 64-bit, with the WebView2 runtime, which the installer adds if it is missing.
- Builds are still not signed by Apple or Microsoft, so the first launch needs a few extra steps.
  The downloads page shows them.
