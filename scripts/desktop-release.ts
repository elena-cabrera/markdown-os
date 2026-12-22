/**
 * Checks the desktop release build that `pnpm build:desktop [--target <triple>]` left in the
 * cargo target directory, then copies its installer to dist/installers under the stable name
 * the site's /download links expect. Pass the same `--target` as the build.
 *
 * Checks: installer and app sizes; no end-to-end test hooks in the shipped binaries; the app
 * starts; on macOS, the signature (`codesign --verify --deep --strict`) and architectures
 * (`lipo`) of the app, both as built and as copied out of the DMG.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { checkStarts } from "./desktop-launch.ts";
import { currentVersion, ROOT } from "./versions.ts";

const MIB = 1024 * 1024;
const BUDGET = { installer: 20 * MIB, app: 40 * MIB };
/** Strings only the `e2e` feature compiles in (apps/desktop/src-tauri/src/e2e.rs, dialogs.rs). */
const TEST_HOOK_MARKERS = ["MARKDOWN_OS_E2E", "webdriver"];
const ARCH: Record<string, string> = { universal: "universal", aarch64: "arm64", x86_64: "x64" };

const { values } = parseArgs({ options: { target: { type: "string" } } });
const triple = values.target;
const version = currentVersion();
const arch = archLabel();
const out = (command: string, args: string[]) => execFileSync(command, args, { encoding: "utf8" });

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
    const text = readFileSync(binary).toString("latin1").toLowerCase();
    const found = TEST_HOOK_MARKERS.filter((marker) => text.includes(marker.toLowerCase()));
    if (found.length > 0) throw new Error(`${binary} contains test hooks: ${found.join(", ")}`);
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
const dest = join(ROOT, "dist/installers");
mkdirSync(dest, { recursive: true });
copyFileSync(installer, join(dest, stableName));
console.log(`${basename(installer)} -> dist/installers/${stableName}`);
