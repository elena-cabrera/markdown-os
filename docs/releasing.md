# CI and releasing

## Workflows

| File | When | What |
|---|---|---|
| `.github/workflows/ci.yml` | Every pull request and push to `master`; called by `release.yml` | All checks. Its last job, `ci`, fails unless every other job passed, so branch protection on `master` needs only the one required check **ci**. |
| `.github/workflows/wheels.yml` | Called by `ci.yml` and `publish.yml` | The Python wheels with the editor embedded, installed and run. |
| `.github/workflows/release.yml` | A pushed tag `v*` | Checks the version, runs `ci.yml` on the tagged commit, publishes the GitHub release, then starts `publish.yml` and the site deploy. |
| `.github/workflows/publish.yml` | Started by `release.yml`, or by hand with a tag | Builds the wheels for that tag and uploads them to PyPI. |
| `.github/workflows/nightly.yml` | Every night, or by hand | The markdown engine's fuzz suite with 100,000 cases per mode and a new seed, and the desktop smoke tests on Apple silicon. |

Every action is pinned to a full commit SHA with its version in a comment; Dependabot
(`.github/dependabot.yml`) proposes grouped weekly updates for actions, npm and cargo.

### What CI checks

- **checks**: repository hygiene (`node scripts/check-repo.ts`: every path valid on Windows,
  no committed `node_modules` or build output, no file over 5 MB, one version in every manifest),
  Biome with warnings as errors, TypeScript, unit tests (including the byte-exact round-trip
  corpus and the fuzz suite at its small default budget).
- **browser**: the editor tests in Chromium and WebKit.
- **e2e**: Playwright against the web build (Chromium, WebKit) and against the real CLI binary.
- **site**: builds the site and the web app, runs the site's tests, then
  `node scripts/check-site.ts`: the web app's entry JavaScript (500 KiB on disk, 200 KiB gzip
  with its CSS), the landing's first view (150 KiB gzip) and every same-site link.
- **rust**: `cargo fmt`, `clippy -D warnings` and tests on Linux, macOS and Windows. Linux
  covers the core and the CLI; macOS and Windows add the desktop app with all features.
- **desktop**: builds the real installers (universal DMG on `macos-26-intel`, x64 NSIS setup on
  `windows-2025`), then `node scripts/desktop-release.ts` checks them: installer under 20 MiB, app
  under 40 MiB, no end-to-end test hooks in the shipped binary, the app starts (five launches,
  whose times it prints but never judges) and, on macOS, `codesign --verify --deep --strict` and
  `lipo -verify_arch x86_64 arm64` on the app as built and as found inside the DMG. `pnpm test:desktop` then runs the smoke suite against the app built with
  its test hooks. The installers are kept as artifacts for 7 days.
- **wheels**: macOS universal2, Windows x64, Linux x64 and arm64 (manylinux 2.28) and the sdist;
  each wheel is installed and `scripts/smoke-cli.py` runs the command and loads the served editor.

Tests that assert milliseconds (`perf.test.ts`, `performance.test.ts`) do not run in CI: shared
runners are too noisy for them. Run them locally (`pnpm test:unit`, `pnpm test:browser`) and use
the benchmarks in `bench/`. CI gates speed through sizes instead.

### Running the checks locally

```bash
pnpm check                         # Biome, TypeScript, repository hygiene
pnpm test:unit && pnpm test:browser && pnpm test:e2e
pnpm build:web && pnpm check:site
pnpm build:desktop --target universal-apple-darwin   # needs: rustup target add x86_64-apple-darwin
node scripts/desktop-release.ts --target universal-apple-darwin
```

## Making a release

1. On a branch, set the version everywhere at once and write the notes:

   ```bash
   pnpm set-version 2.1.0
   ```

   This updates every `package.json`, the Cargo workspace and `Cargo.lock`. The desktop app and
   the Python package take their version from the Cargo workspace. In `CHANGELOG.md`, add a
   section `## 2.1.0 (YYYY-MM-DD)`: its text becomes the release notes.
2. Merge the pull request once CI is green.
3. Tag the merged commit on `master` and push the tag:

   ```bash
   git tag -a v2.1.0 -m "Markdown-OS 2.1.0"
   git push origin v2.1.0
   ```

`release.yml` then:

1. fails unless the tag is `v` plus the version of every manifest, and `CHANGELOG.md` has a dated
   section for it;
2. runs all of `ci.yml` on the tagged commit, including the installers;
3. checks that the tag still points at the commit that was built, writes `SHA256SUMS`, creates a
   **draft** release with `markdown-os-macos-universal.dmg`, `markdown-os-windows-x64-setup.exe`
   and `SHA256SUMS`, and checks that exactly those three assets are attached;
4. publishes the release and marks it Latest, so `/download/mac` and `/download/windows` on the
   site (which redirect to `releases/latest/download/<stable name>`) serve it. A pre-release tag
   such as `v2.1.0-beta.1` is published as a pre-release and never becomes Latest;
5. starts `publish.yml` for the tag (`gh workflow run`), which uploads the wheels to PyPI;
6. calls the Vercel deploy hook, when the `VERCEL_DEPLOY_HOOK_URL` secret exists, so
   `/downloads` and the version on the site are rebuilt.

If any job fails, nothing is published. Fix the cause and re-run the failed jobs; a draft left by
an earlier attempt is replaced. If only PyPI failed, run
`gh workflow run publish.yml --ref v2.1.0 -f tag=v2.1.0` again (PyPI refuses to replace files it
already has, so a partial upload needs a new version).

## Settings the workflows rely on

- Branch protection on `master`: require the status check **ci**.
- Environment **pypi**, and on PyPI a trusted publisher for this repository with workflow
  `publish.yml` and environment `pypi`. Renaming either breaks publishing.
- Secret `VERCEL_DEPLOY_HOOK_URL` (optional): a deploy hook of the Vercel project.
- Workflow permissions default to read; `release.yml` asks for `contents: write` and
  `actions: write` in its release job only.

## Signing

The macOS app is ad-hoc signed and the Windows installer is unsigned, so users confirm the first
launch (see the README). Developer ID signing and notarisation on macOS, and Authenticode signing
on Windows (for example through SignPath for open source projects), would remove that step; both
need certificates the project does not have yet.
