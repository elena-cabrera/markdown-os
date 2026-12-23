# CI and releasing

## Workflows

| File | When | What |
|---|---|---|
| `.github/workflows/ci.yml` | Every pull request and push to `master`; called by `release.yml` | All checks. Its last job, `ci`, fails unless every other job passed, so branch protection on `master` needs only the one required check **ci**. |
| `.github/workflows/wheels.yml` | Called by `ci.yml` and `publish.yml` | The Python wheels with the editor embedded, installed and run. |
| `.github/workflows/release.yml` | A pushed tag `v*` | Checks the version, runs `ci.yml` on the tagged commit, signs the update packages, publishes the GitHub release, then starts `publish.yml` and the site deploy. |
| `.github/workflows/publish.yml` | Started by `release.yml`, or by hand with a tag | Builds the wheels for that tag and uploads them to PyPI. |
| `.github/workflows/nightly.yml` | Every night, or by hand | The markdown engine's fuzz suite with 100,000 cases per mode and a new seed, and the desktop smoke tests on Apple silicon. |

Every action is pinned to a full commit SHA with its version in a comment; Dependabot
(`.github/dependabot.yml`) proposes grouped weekly updates for actions, npm and cargo.

### What CI checks

- **checks**: repository hygiene (`node scripts/check-repo.ts`: every path valid on Windows,
  no committed `node_modules` or build output, no file over 5 MB, one version in every manifest),
  Biome with warnings as errors, TypeScript, unit tests (including the byte-exact round-trip
  corpus and the fuzz suite at its small default budget), and the release scripts' tests
  (`node --test "scripts/*.test.ts"`: signing and checking update packages with a throwaway key).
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
  `lipo -verify_arch x86_64 arm64` on the app as built and as found inside the DMG. On macOS
  it also packs the app into the update package `markdown-os-macos-universal.app.tar.gz` (the
  app at its root, no AppleDouble files, links and modes kept), unpacks it again and checks the
  copy the same way. `pnpm test:desktop` then runs the smoke and update tests against the app
  built with its test hooks. The installers and the update package are kept as artifacts for
  7 days.
- **updates**: on Linux, as in a release, `node scripts/update-rehearsal.ts` signs the packages
  the desktop jobs built with a throwaway key, checks the signatures and writes `latest.json`.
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
3. checks that the tag still points at the commit that was built;
4. signs the update packages (`node scripts/update-manifest.ts`, see [Updates](#updates)),
   checks each signature against the public key the app ships with and writes `latest.json`;
5. writes `SHA256SUMS` for the three packages, creates a **draft** release and checks that it
   holds exactly these assets:

   | Asset | What |
   |---|---|
   | `markdown-os-macos-universal.dmg` | macOS installer |
   | `markdown-os-windows-x64-setup.exe` | Windows installer, also the Windows update |
   | `markdown-os-macos-universal.app.tar.gz` | macOS update package |
   | `latest.json` | What the app reads to find an update |
   | `SHA256SUMS` | Checksums of the first three |

6. publishes the release and marks it Latest, so `/download/mac` and `/download/windows` on the
   site (which redirect to `releases/latest/download/<stable name>`) and the updater serve it. A
   pre-release tag such as `v2.1.0-beta.1` is published as a pre-release and never becomes
   Latest, so the updater never offers it;
7. starts `publish.yml` for the tag (`gh workflow run`), which uploads the wheels to PyPI;
8. downloads `releases/latest/download/latest.json` as the app does, checks that it announces
   the new version and that both packages download (stable releases only);
9. calls the Vercel deploy hook, when the `VERCEL_DEPLOY_HOOK_URL` secret exists, so
   `/downloads` and the version on the site are rebuilt.

If any job fails, nothing is published. Fix the cause and re-run the failed jobs; a draft left by
an earlier attempt is replaced. If only PyPI failed, run
`gh workflow run publish.yml --ref v2.1.0 -f tag=v2.1.0` again (PyPI refuses to replace files it
already has, so a partial upload needs a new version).

## Settings the workflows rely on

- Branch protection on `master`: require the status check **ci**.
- Environment **pypi**, and on PyPI a trusted publisher for this repository with workflow
  `publish.yml` and environment `pypi`. Renaming either breaks publishing.
- Secret `TAURI_SIGNING_PRIVATE_KEY` (required): the updater's private key, the whole contents
  of the key file, made without a password. Only the signing step of `release.yml` receives it;
  a release fails early without it.
- Secret `VERCEL_DEPLOY_HOOK_URL` (optional): a deploy hook of the Vercel project.
- Workflow permissions default to read; `release.yml` asks for `contents: write` and
  `actions: write` in its release job only.

## Updates

The desktop app asks GitHub for the latest release when it starts and every hour while it is open
(2.0.0 and 2.0.1: once a day, at the start). When that is newer it offers **Update and restart**.
Nothing is downloaded or installed before the user clicks it; then the official Tauri updater
(`tauri-plugin-updater`) reads
`https://github.com/elena-cabrera/markdown-os/releases/latest/download/latest.json`.

- `latest.json` lists, for `darwin-aarch64`, `darwin-x86_64` (both the universal
  `.app.tar.gz`) and `windows-x86_64` (the NSIS setup), a URL pinned to the release's tag and a
  signature.
- The signatures are minisign (Ed25519 over the BLAKE2b-512 of the file), made by
  `tauri signer sign --app-version <version>`. The app checks them with the public key in
  `apps/desktop/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`), and with
  `requireSignedVersion` it also refuses a package signed for another version than the one
  announced, so a changed `latest.json` cannot push an older release.
- `scripts/update-manifest.ts` signs, then checks every signature itself against that public key
  (key id, file, trusted comment, version) before anything is published. A secret that does not
  match the public key stops the release.
- On macOS the app replaces itself and restarts. The app downloads the package itself, so it
  carries no quarantine flag and Gatekeeper does not ask again. On Windows the app downloads the
  setup and starts it itself.

### The key

The private key was made once with
`pnpm --dir apps/desktop exec tauri signer generate -p "" -w <file>` and is kept outside the repository; GitHub holds a copy as `TAURI_SIGNING_PRIVATE_KEY`. The
public key in `tauri.conf.json` is not secret. Never commit the private key, and never give the
secret to a workflow that runs code from pull requests.

- **If the key is lost**, installed copies refuse updates signed with any other key, forever.
  Make a new key, put its public key in `tauri.conf.json`, set the new secret and release:
  everyone has to download that version by hand once, from the downloads page. Say so in the
  release notes.
- **If the key leaks**, whoever has it can sign packages the app accepts. They still need to get
  them served from this repository's releases, so also check who can publish releases. Change the
  key at once, as below, and delete the old secret.
- **To change the key**, release one version whose app carries the new public key but whose
  packages are signed with the old key, which is what installed copies trust. The check in
  `update-manifest.ts` reads the public key of the commit being released, so for that one release
  point `shippedPublicKey()` at the old key in the release's pull request, and undo that in the
  next. From the next release on, sign with the new key only.

### Code signing later

Developer ID signing and notarisation on macOS, or Authenticode on Windows, change the bytes of
the app and the installer. They must happen in the desktop job, before the update package is
packed and before the release job signs for the updater: the updater's signature covers the
exact files that are published.

### Testing an update

- `node --test "scripts/*.test.ts"`: signing and checking with a throwaway key; another key, a
  changed file, another version and a legacy signature are refused; the shape of `latest.json`.
- `pnpm test:desktop`: the desktop tests, including the update test in `e2e/desktop`.
- The whole signing step on real packages, with a throwaway key and without the app's public key:

  ```bash
  pnpm build:desktop --target universal-apple-darwin
  node scripts/desktop-release.ts --target universal-apple-darwin
  # with the Windows setup from CI's installer-Windows artifact in dist/installers as well
  node scripts/update-rehearsal.ts dist/installers
  ```

- After a release, the `updater` job of `release.yml` checks what installed apps see. By hand:
  open the previous version; it offers the new one.

## Signing

The macOS app is ad-hoc signed and the Windows installer is unsigned, so users confirm the first
launch (see the README). Updates installed from the app do not ask again on macOS. Developer ID
signing and notarisation on macOS, and Authenticode signing on Windows (for example through
SignPath for open source projects), would remove that step; both need certificates the project
does not have yet.
