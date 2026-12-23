/**
 * Checks the desktop release build that `pnpm build:desktop [--target <triple>]` left in the
 * cargo target directory, then copies its installer to dist/installers under the stable name
 * the site's /download links expect. Pass the same `--target` as the build. On macOS it also
 * packs the app into the update package the updater installs (`<name>.app.tar.gz`); on Windows
 * the updater runs the installer itself.
 *
 * Checks: installer and app sizes; no end-to-end test hooks in the shipped binaries, which must
 * also hold the updater's public key and endpoints from tauri.conf.json (a test build swaps them
 * through TAURI_CONFIG or --config); the app starts; on macOS, the signature (`codesign --verify --deep --strict`) and architectures
 * (`lipo`) of the app as built, as copied out of the DMG and as unpacked from the update package,
 * which must also hold the same files, links and modes.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { checkStarts } from "./desktop-launch.ts";
import { currentVersion, ROOT } from "./versions.ts";

const MIB = 1024 * 1024;
const BUDGET = { installer: 20 * MIB, app: 40 * MIB };
/** Strings only the `e2e` feature compiles in (apps/desktop/src-tauri/src/e2e.rs, dialogs.rs). */
const TEST_HOOK_MARKERS = ["MARKDOWN_OS_E2E", "webdriver"];
/** What the shipped app must trust and poll; every test build replaces them. */
const UPDATER = (
  JSON.parse(readFileSync(join(ROOT, "apps/desktop/src-tauri/tauri.conf.json"), "utf8")) as {
    plugins: { updater: { pubkey: string; endpoints: string[] } };
  }
).plugins.updater;
const ARCH: Record<string, string> = { universal: "universal", aarch64: "arm64", x86_64: "x64" };

const { values } = parseArgs({ options: { target: { type: "string" } } });
const triple = values.target;
const version = currentVersion();
const arch = archLabel();
const out = (command: string, args: string[]) => execFileSync(command, args, { encoding: "utf8" });
const dest = join(ROOT, "dist/installers");

function archLabel(): string {
  const cpu = triple?.split("-")[0] ?? (process.arch === "arm64" ? "aarch64" : "x86_64");
  const label = ARCH[cpu];
  if (!label) throw new Error(`No installer name for target ${triple}`);
  return label;
}

function targetDir(): string {
  const metadata = out("cargo", ["metadata", "--format-version", "1", "--no-deps"]);
  return (JSON.parse(metadata) as { target_directory: string }).target_directory;
}

function filesIn(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => filesIn(join(path, name)));
}

const sizeOf = (path: string) => filesIn(path).reduce((sum, file) => sum + statSync(file).size, 0);

/** The one file in `dir` whose name carries this version and ends with `suffix`. */
function versioned(dir: string, suffix: string): string {
  const matches = readdirSync(dir).filter(
    (name) => name.includes(`_${version}_`) && name.endsWith(suffix),
  );
  if (matches.length !== 1) {
    throw new Error(
      `Expected one *_${version}_*${suffix} in ${dir}, found: ${matches.join(", ") || "none"}`,
    );
  }
  return join(dir, matches[0] as string);
}

function checkSize(label: string, path: string, limit: number): void {
  const bytes = sizeOf(path);
  console.log(`${label}: ${(bytes / MIB).toFixed(2)} MiB (budget ${limit / MIB} MiB)`);
  if (bytes > limit) throw new Error(`${label} is over its budget`);
}

function checkNoTestHooks(binaries: string[]): void {
  for (const binary of binaries) {
    const text = readFileSync(binary).toString("latin1");
    const lower = text.toLowerCase();
    const found = TEST_HOOK_MARKERS.filter((marker) => lower.includes(marker.toLowerCase()));
    if (found.length > 0) throw new Error(`${binary} contains test hooks: ${found.join(", ")}`);
    const missing = [UPDATER.pubkey, ...UPDATER.endpoints].filter((value) => !text.includes(value));
    if (missing.length > 0) {
      throw new Error(
        `${binary} lacks the updater settings of tauri.conf.json: ${missing.join(", ")}`,
      );
    }
  }
  console.log(`No test hooks in ${binaries.map((binary) => basename(binary)).join(", ")}`);
}

function checkMacApp(app: string, universal: boolean): void {
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app], {
    stdio: "inherit",
  });
  const binaries = filesIn(join(app, "Contents/MacOS"));
  if (universal) {
    for (const binary of binaries)
      execFileSync("lipo", [binary, "-verify_arch", "x86_64", "arm64"]);
    console.log(`${basename(app)}: x86_64 and arm64`);
  }
  checkNoTestHooks(binaries);
}

function checkDmgContents(dmg: string, appName: string, universal: boolean): void {
  execFileSync("hdiutil", ["verify", dmg], { stdio: "inherit" });
  const mountpoint = mkdtempSync(join(tmpdir(), "markdown-os-dmg-"));
  execFileSync("hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mountpoint, dmg]);
  try {
    checkMacApp(join(mountpoint, appName), universal);
  } finally {
    execFileSync("hdiutil", ["detach", mountpoint]);
    rmdirSync(mountpoint);
  }
}

/** Every entry under `root` with its mode, size and link target, to compare two copies. */
function tree(root: string): string {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .sort()
    .map((path) => {
      const entry = lstatSync(join(root, path));
      const link = entry.isSymbolicLink() ? ` -> ${readlinkSync(join(root, path))}` : "";
      return `${path} ${entry.mode.toString(8)} ${entry.isFile() ? entry.size : ""}${link}`;
    })
    .join("\n");
}

/**
 * The updater unpacks this archive and takes its first path component as the app, so the app
 * sits at its root. Without AppleDouble files or extended attributes, with links and modes.
 */
function packUpdate(app: string, archive: string, universal: boolean): void {
  execFileSync("tar", ["-czf", archive, "--no-xattrs", "-C", dirname(app), basename(app)], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  const name = basename(app);
  const stray = out("tar", ["-tzf", archive])
    .split("\n")
    .filter(Boolean)
    .filter((entry) => !`${entry}/`.startsWith(`${name}/`) || basename(entry).startsWith("._"));
  if (stray.length > 0) throw new Error(`Unexpected entries in ${archive}: ${stray.join(", ")}`);
  const unpacked = mkdtempSync(join(tmpdir(), "markdown-os-update-"));
  try {
    execFileSync("tar", ["-xzf", archive, "-C", unpacked]);
    checkMacApp(join(unpacked, name), universal);
    if (tree(join(unpacked, name)) !== tree(app)) {
      throw new Error(`${basename(archive)} does not unpack to the same files as ${name}`);
    }
  } finally {
    rmSync(unpacked, { recursive: true, force: true });
  }
  checkSize("Update package", archive, BUDGET.installer);
  console.log(`${name} -> dist/installers/${basename(archive)}`);
}

interface Build {
  executable: string;
  installer: string;
  stableName: string;
}

function macos(bundle: string): Build {
  const universal = triple === "universal-apple-darwin";
  const app = join(bundle, "macos/Markdown-OS.app");
  const dmg = versioned(join(bundle, "dmg"), ".dmg");
  checkSize("Installed app", app, BUDGET.app);
  checkMacApp(app, universal);
  checkDmgContents(dmg, basename(app), universal);
  mkdirSync(dest, { recursive: true });
  packUpdate(app, join(dest, `markdown-os-macos-${arch}.app.tar.gz`), universal);
  const executable = join(app, "Contents/MacOS/Markdown-OS");
  return { executable, installer: dmg, stableName: `markdown-os-macos-${arch}.dmg` };
}

function windows(release: string, bundle: string): Build {
  const executable = join(release, "Markdown-OS.exe");
  checkSize("App executable", executable, BUDGET.app);
  checkNoTestHooks([executable]);
  const setup = versioned(join(bundle, "nsis"), "-setup.exe");
  return { executable, installer: setup, stableName: `markdown-os-windows-${arch}-setup.exe` };
}

const release = join(targetDir(), ...(triple ? [triple] : []), "release");
const bundle = join(release, "bundle");
const { executable, installer, stableName } =
  process.platform === "darwin" ? macos(bundle) : windows(release, bundle);
checkSize("Installer", installer, BUDGET.installer);
await checkStarts(executable);
mkdirSync(dest, { recursive: true });
copyFileSync(installer, join(dest, stableName));
console.log(`${basename(installer)} -> dist/installers/${stableName}`);
