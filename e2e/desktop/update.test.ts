/**
 * The real update: the app at this version, installed the way users have it, updates itself to
 * 99.0.0 from a local server with a throwaway key (see run.ts). macOS: an ad-hoc signed .app
 * started with `open`. Windows: NSIS installers, installed for the current user and removed
 * afterwards. The apps report over a socket (`E2EListener`): `open` and the installer give them
 * no stdio of ours.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type DesktopApp, E2EListener, type Hello, typeAfter, within } from "./app.ts";

const IDENTIFIER = "com.markdownos.desktop.e2e";
const NEXT = "99.0.0";
/** Newer than the app, older than `NEXT`. */
const OLDER = "98.0.0";
const RELEASE_PAGE = `https://github.com/elena-cabrera/markdown-os/releases/tag/v${NEXT}`;
const macos = process.platform === "darwin";
const windows = process.platform === "win32";
const setup = JSON.parse(process.env.MARKDOWN_OS_E2E_UPDATE ?? "null") as {
  current: string;
  next: string;
  key: string;
  port: number;
  version: string;
} | null;

/** Names a path has to survive on its way through the restart. */
const FOLDER = windows ? "-it's café & 100% notes" : `-it's "a" café & 100% notes`;
const FIRST = "first doc.md";
const SECOND = "sub/ü & %20.md";

/** What the update server answers. */
type Serving =
  | "good"
  | "an older release"
  | "one byte changed"
  | "signed for another version"
  | "not JSON"
  | "cut";

let work: string;
let installed: Installed;
let listener: E2EListener;
let server: http.Server;
let serving: Serving = "good";
let packageRequests = 0;
let packages: { good: Buffer; signature: string; otherVersionSignature: string };
let folder: string;
let app: DesktopApp | null = null;
let hello: Hello;

/** The app as the user has it. */
interface Installed {
  /** The .app, or the installation folder. */
  dir: string;
  exe: string;
  start(target: string): void;
  remove(): void;
}

function cacheDir(): string {
  return windows
    ? path.join(process.env.LOCALAPPDATA ?? "", IDENTIFIER)
    : path.join(process.env.HOME ?? "", "Library/Caches", IDENTIFIER);
}

function run(file: string, args: string[], what: string): string {
  const result = spawnSync(file, args, { encoding: "utf8", timeout: 120_000 });
  assert.equal(result.status, 0, `${what} failed: ${result.error ?? result.stderr}`);
  return result.stdout;
}

/** Polls `check` until it holds, for at most `timeoutMs`; `what` says what is awaited. */
async function until(what: string, check: () => boolean, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline)
      throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(100);
  }
}

/** Every file, link and mode under `dir`, hashed: equal hashes, equal trees. */
function treeHash(dir: string): string {
  const hash = createHash("sha256");
  const walk = (current: string) => {
    for (const name of readdirSync(current).sort()) {
      const full = path.join(current, name);
      const stats = lstatSync(full);
      hash.update(`${path.relative(dir, full)}\0${stats.mode}\0`);
      if (stats.isSymbolicLink()) hash.update(readlinkSync(full));
      else if (stats.isDirectory()) walk(full);
      else hash.update(readFileSync(full));
    }
  };
  walk(dir);
  return hash.digest("hex");
}

function sign(file: string, version: string): string {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("TAURI_SIGNING_")),
  );
  const desktop = path.resolve(import.meta.dirname, "../../apps/desktop");
  const args = ["exec", "tauri", "signer", "sign", "-f", setup?.key ?? ""];
  const result = spawnSync("pnpm", [...args, "--app-version", version, file], {
    cwd: desktop,
    // Not `-p ""`: through cmd.exe the empty argument disappears.
    env: { ...env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" },
    encoding: "utf8",
    shell: windows,
    timeout: 60_000,
  });
  assert.equal(result.status, 0, `signing ${file} failed: ${result.stderr}`);
  return readFileSync(`${file}.sig`, "utf8");
}

/** A bundle around `binary`, ad-hoc signed as the release is. */
function macBundle(binary: string, at: string, version: string): string {
  const bundle = path.join(at, "Markdown-OS E2E.app");
  mkdirSync(path.join(bundle, "Contents", "MacOS"), { recursive: true });
  copyFileSync(binary, path.join(bundle, "Contents", "MacOS", "markdown-os-e2e"));
  chmodSync(path.join(bundle, "Contents", "MacOS", "markdown-os-e2e"), 0o755);
  writeFileSync(
    path.join(bundle, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>markdown-os-e2e</string>
<key>CFBundleIdentifier</key><string>${IDENTIFIER}</string>
<key>CFBundleName</key><string>Markdown-OS E2E</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
`,
  );
  run("/usr/bin/codesign", ["--force", "--sign", "-", bundle], "ad-hoc signing");
  return bundle;
}

const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

function installMac(): { installed: Installed; update: Buffer } {
  assert.ok(setup);
  const bundle = macBundle(setup.current, path.join(work, "Applications"), setup.version);
  const staging = macBundle(setup.next, path.join(work, "staging"), NEXT);
  const archive = path.join(work, "markdown-os-macos-universal.app.tar.gz");
  execFileSync(
    "/usr/bin/tar",
    ["-czf", archive, "-C", path.dirname(staging), path.basename(staging)],
    { env: { ...process.env, COPYFILE_DISABLE: "1" } },
  );
  return {
    update: readFileSync(archive),
    installed: {
      dir: bundle,
      exe: path.join(bundle, "Contents", "MacOS", "markdown-os-e2e"),
      // As Finder does: through Launch Services, which hands over the folder as an open event.
      start: (target) => run("/usr/bin/open", ["-a", bundle, target], "open"),
      remove: () => spawnSync(LSREGISTER, ["-u", bundle]),
    },
  };
}

function installWindows(): { installed: Installed; update: Buffer } {
  assert.ok(setup);
  const dir = path.join(process.env.LOCALAPPDATA ?? "", "Markdown-OS E2E");
  run(setup.current, ["/S"], "the installer of the current version");
  const exe = path.join(dir, "Markdown-OS E2E.exe");
  assert.ok(existsSync(exe), `${exe} was not installed`);
  return {
    update: readFileSync(setup.next),
    installed: {
      dir,
      exe,
      start: (target) => spawn(exe, [target], { detached: true, stdio: "ignore" }).unref(),
      remove: () => {
        // `_?=` runs it in place, so it ends when it is done instead of handing over to a copy.
        spawnSync(path.join(dir, "uninstall.exe"), ["/S", `_?=${dir}`], { timeout: 120_000 });
        rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      },
    },
  };
}

function manifest(): string {
  const older = serving === "an older release";
  const signature =
    older || serving === "signed for another version"
      ? packages.otherVersionSignature
      : packages.signature;
  const url = `http://127.0.0.1:${setup?.port}/package`;
  const entry = { signature, url };
  return JSON.stringify({
    version: older ? OLDER : NEXT,
    notes: "Test release",
    pub_date: new Date().toISOString(),
    platforms: { "darwin-aarch64": entry, "darwin-x86_64": entry, "windows-x86_64": entry },
  });
}

function serve(request: http.IncomingMessage, response: http.ServerResponse): void {
  if (request.url === "/latest.json") {
    response.setHeader("Content-Type", "application/json");
    response.end(serving === "not JSON" ? "<html>Rate limited</html>" : manifest());
    return;
  }
  if (request.url !== "/package") {
    response.statusCode = 404;
    response.end();
    return;
  }
  packageRequests++;
  let body = packages.good;
  if (serving === "one byte changed") {
    body = Buffer.from(body);
    const middle = Math.floor(body.length / 2);
    body[middle] = (body[middle] ?? 0) ^ 0xff;
  }
  response.setHeader("Content-Length", body.length);
  if (serving === "cut") {
    // The server goes away halfway through.
    response.write(body.subarray(0, Math.floor(body.length / 2)), () => request.socket.destroy());
    return;
  }
  response.end(body);
}

const BANNER = `(document.querySelector(".update-banner")?.textContent ?? "")`;
const button = (label: string) =>
  `[...document.querySelectorAll(".update-banner button")].find((b) => b.textContent === ${JSON.stringify(label)})`;

/** Makes the page find 99.0.0 in its last check, then reloads it to show the notice. */
async function offerUpdate(desktop: DesktopApp): Promise<void> {
  const check = JSON.stringify({ at: Date.now(), latest: { version: NEXT, url: RELEASE_PAGE } });
  await desktop.eval(`localStorage.removeItem("markdown-os-dismissed-update") ?? true`);
  await desktop.eval(
    `localStorage.setItem("markdown-os-update-check", ${JSON.stringify(check)}) ?? true`,
  );
  await desktop.eval("(window.reloading = true) && location.reload()").catch(() => {});
  await desktop.waitFor(
    `!window.reloading && ${button("Update and restart")} !== undefined`,
    20_000,
  );
}

const TABS = `[...document.querySelectorAll("[role=tab]")].map((tab) => tab.textContent.replace("×", ""))`;

/** Opens both documents in tabs, the second one active. */
async function openTabs(desktop: DesktopApp): Promise<void> {
  for (const name of [path.basename(FIRST), path.basename(SECOND)]) {
    await desktop.waitFor(`document.querySelectorAll("[role=treeitem]").length >= 3`);
    await desktop.eval(
      `[...document.querySelectorAll("[role=treeitem]")].find((item) => item.textContent.endsWith(${JSON.stringify(name)})).click() ?? true`,
    );
    await desktop.waitFor(
      `document.querySelector("[role=tab][aria-selected=true]")?.textContent.includes(${JSON.stringify(name)})`,
    );
  }
}

/** Puts the second document back as it was, from outside the app. */
async function resetSecond(desktop: DesktopApp): Promise<void> {
  writeFileSync(path.join(folder, SECOND), "# Second\n\nSecond paragraph.\n");
  await desktop.waitFor(
    `document.querySelector(".ProseMirror")?.textContent === "SecondSecond paragraph."`,
  );
}

async function documentOnDisk(file: string, expected: string): Promise<void> {
  await until(
    `${file} to hold the typed text`,
    () => readFileSync(file, "utf8") === expected,
    10_000,
  );
}

describe("updating the app", { skip: !setup || !(macos || windows) }, () => {
  let original: string;

  before(async () => {
    assert.ok(setup);
    work = mkdtempSync(path.join(process.env.MARKDOWN_OS_E2E_TMP ?? tmpdir(), "desktop-update-"));
    folder = path.join(work, FOLDER);
    mkdirSync(path.join(folder, "sub"), { recursive: true });
    writeFileSync(path.join(folder, FIRST), "# First\n\nFirst paragraph.\n");
    writeFileSync(path.join(folder, SECOND), "# Second\n\nSecond paragraph.\n");

    const made = macos ? installMac() : installWindows();
    installed = made.installed;
    const good = path.join(work, "update.package");
    writeFileSync(good, made.update);
    const other = path.join(work, "other-version.package");
    writeFileSync(other, made.update);
    packages = {
      good: made.update,
      signature: sign(good, NEXT),
      otherVersionSignature: sign(other, OLDER),
    };
    server = http.createServer(serve);
    await new Promise<void>((resolve) => server.listen(setup.port, "127.0.0.1", resolve));
    listener = await E2EListener.start(cacheDir());
    original = treeHash(installed.dir);

    installed.start(folder);
    ({ app, hello } = await listener.next("the installed app to start"));
    assert.equal(hello.version, setup.version);
  });

  after(async () => {
    await app?.quit().catch(() => null);
    app?.kill();
    listener?.close();
    server?.close();
    installed?.remove();
    rmSync(path.join(cacheDir(), "reopen.json"), { force: true });
    if (work) rmSync(work, { recursive: true, force: true });
  });

  for (const refusal of [
    "one byte changed",
    "signed for another version",
    "not JSON",
    "cut",
  ] as const) {
    it(`refuses a package or manifest that is ${refusal === "cut" ? "cut off" : refusal}`, async () => {
      assert.ok(app);
      const file = path.join(folder, SECOND);
      const typed = `Second paragraph. ${refusal}`;
      // The first case opens the documents; the later ones find the active one reopened.
      if (refusal === "one byte changed") await openTabs(app);
      await resetSecond(app);
      assert.ok(await app.eval(typeAfter("Second paragraph.", ` ${refusal}`)));
      await documentOnDisk(file, `# Second\n\n${typed}\n`);
      await offerUpdate(app);
      serving = refusal;
      await app.eval(`${button("Update and restart")}.click() ?? true`);
      await app.waitFor(`${BANNER}.includes("could not be downloaded")`, 90_000);
      assert.equal(
        await app.eval(BANNER),
        `Markdown-OS ${NEXT} could not be downloaded.DownloadNot now`,
      );
      assert.equal(await app.eval(`document.querySelector(".update-cover")`), null);
      assert.equal(await app.eval("1 + 1"), 2);
      assert.equal(readFileSync(file, "utf8"), `# Second\n\n${typed}\n`);
      assert.equal(treeHash(installed.dir), original, "the installed app changed");
    });
  }

  it("installs nothing when the user stays to keep changes that cannot be saved", async () => {
    assert.ok(app);
    serving = "an older release";
    packageRequests = 0;
    const file = path.join(folder, SECOND);
    await offerUpdate(app);
    await resetSecond(app);
    chmodSync(file, 0o444);
    try {
      assert.ok(await app.eval(typeAfter("Second paragraph.", " Kept")));
      const stay = `[...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent === "Cancel")`;
      // The second time a newer version is out: the package kept from the first is not it.
      for (const downloads of [1, 2]) {
        await app.eval(`${button("Update and restart")}.click() ?? true`);
        await app.waitFor(`${stay} !== undefined`, 90_000);
        await app.eval(`${stay}.click() ?? true`);
        await app.waitFor(`${button("Update and restart")} !== undefined`);
        assert.equal(await app.eval(`document.querySelector(".update-cover")`), null);
        assert.equal(treeHash(installed.dir), original, "the installed app changed");
        assert.equal(packageRequests, downloads);
        serving = "good";
      }
    } finally {
      chmodSync(file, 0o644);
    }
  });

  it("saves, installs 99.0.0 and reopens the same folder and document", async () => {
    assert.ok(app && setup);
    const before = hello;
    const file = path.join(folder, SECOND);
    const typed = "# Second\n\nSecond paragraph. Kept Typed\n";
    await openTabs(app);
    const tabs = await app.eval<string[]>(TABS);
    assert.equal(tabs.length, 2);
    assert.ok(await app.eval(typeAfter("Kept", " Typed")));
    const started = Date.now();
    await app.eval(`${button("Update and restart")}.click() ?? true`);

    const old = app;
    app = null;
    assert.equal(await within(old.exited, 60_000, () => "running"), null);
    ({ app, hello } = await listener.next(`version ${NEXT} to start after the update`, 120_000));
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    process.stdout.write(`# updated and restarted in ${seconds} s\n`);

    // Saved before installing: a cut-off edit would show here.
    assert.equal(readFileSync(file, "utf8"), typed);
    // The new version, in a new process, from the same place.
    assert.equal(hello.version, NEXT);
    assert.notEqual(hello.pid, before.pid);
    assert.equal(realpathSync(hello.exe), realpathSync(installed.exe));
    assert.equal(packageRequests, 2, "the download was not reused");
    // The same folder, tabs and active document.
    await app.waitFor(`document.querySelectorAll("[role=tab]").length === 2`, 20_000);
    assert.equal(await app.eval("document.title"), SECOND);
    assert.deepEqual(await app.eval(TABS), tabs);
    await app.waitFor(`document.querySelector(".ProseMirror")?.textContent.includes("Kept Typed")`);
    assert.ok(!existsSync(path.join(cacheDir(), "reopen.json")), "reopen.json was left behind");

    if (macos) {
      run(
        "/usr/bin/codesign",
        ["--verify", "--deep", "--strict", installed.dir],
        "codesign --verify",
      );
      const plist = readFileSync(path.join(installed.dir, "Contents", "Info.plist"), "utf8");
      assert.match(plist, new RegExp(`<string>${NEXT.replaceAll(".", "\\.")}</string>`));
      // The previous bundle went away with the temporary folders the updater made.
      const temp = run("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], "getconf").trim();
      for (const dir of [temp, path.dirname(installed.dir)]) {
        const left = readdirSync(dir).filter((name) => /^tauri_(current|updated)_app/.test(name));
        assert.deepEqual(left, [], `left in ${dir}`);
      }
      assert.deepEqual(readdirSync(path.dirname(installed.dir)), ["Markdown-OS E2E.app"]);
      const waiters = spawnSync("/usr/bin/pgrep", ["-f", "markdown-os-relaunch"]);
      assert.equal(waiters.status, 1, "the relaunch script is still running");
    }
    await app.eval(`localStorage.removeItem("markdown-os-update-check") ?? true`);
  });
});
