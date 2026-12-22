# Web bench adapters

`web-bench.mjs` is version-agnostic; everything that depends on the editor implementation lives in an
adapter module (`export default { ... }`). Functions marked "page-side" are serialised with
`Function.prototype.toString()` and run inside the page, so they must not close over Node variables.

| Field | Kind | Contract |
| --- | --- | --- |
| `name` | string | Label written into results. |
| `initScript` | page-side fn | Runs before app scripts. Must create `window.__bench = { docReady: [] }` and push `{ t0, t, chars }` (performance.now() based) whenever a document finished rendering into the editor. |
| `shellUrl(base)` | node fn | URL of the app with no document open. |
| `shellReady()` | page-side predicate | App shell visible and interactive. |
| `docReady(minChars)` | page-side predicate | A document with at least `minChars` source chars is rendered, visible and editable. |
| `openInApp(name)` | page-side async fn | Opens a workspace file by name from inside the running app; resolves when rendered. |
| `serialize()` | page-side fn, optional | Returns the markdown that save would write. Without it the serialize step is skipped. |
| `editorSelector` | CSS | The editable root. |
| `scrollSelector` | CSS | The element that scrolls the document. |
| `paragraphSelector` | CSS | Top-level prose paragraphs, used as caret targets for typing. |

`adapters/v2.mjs` drives the CLI build. `run-web-v2.mjs` copies the fixtures into a scratch
workspace, serves it with the binary and runs the bench; `medians.mjs` turns raw outputs into the
files in `results/`:

```
pnpm --filter @markdown-os/app build:cli && cargo build --release -p markdown-os
node bench/run-web-v2.mjs --binary target/release/markdown-os --work <scratch> \
  --fixtures doc-10k.md,doc-100k.md --out <scratch>/web-10k-100k.json
node bench/run-web-v2.mjs --binary target/release/markdown-os --work <scratch> --fixtures doc-1m.md \
  --only open,heap,type,scroll --opens 3 --typing-runs 2 --keys 15 --scroll-runs 2 --out <scratch>/web-1m.json
node bench/medians.mjs --out bench/results/v2.json <scratch>/web-10k-100k.json <scratch>/web-1m.json
```

`--browser webkit` runs the same steps in Playwright's WebKit, the engine of the macOS app. WebKit
has no CDP, so there is no CPU throttling, heap or coverage there: compare its numbers with other
WebKit runs only.

`results/v1.json` holds the medians of the v1 (1.3.0) runs on the same machine and fixtures, web and desktop.

The desktop bench (`desktop-bench.mjs --app <.app> --ready cdp|stdout`) measured v1 and is not in this
folder yet: the v2 desktop app is stage 2. A Tauri/WKWebView build has no CDP, so it should print `BENCH_READY <epoch_ms>` to stdout when the UI is usable (e.g. behind an env flag) and be
measured with `--ready stdout`.
