/**
 * `pnpm test:desktop`: builds the page and the desktop binary with its test hooks, under an
 * identifier of its own so it never meets an installed Markdown-OS, then runs the smoke tests
 * and the update test.
 *
 * The update test needs the app twice: at this version, and as version 99.0.0 to update to. Both
 * builds trust a throwaway signing key made here and read their release manifest from a local
 * port, all through TAURI_CONFIG, so the product holds no test code for it. On Windows they are
 * NSIS installers.
 */
import { execFileSync, execSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const desktop = path.join(root, "apps/desktop");
const windows = process.platform === "win32";
const work = mkdtempSync(path.join(process.env.MARKDOWN_OS_E2E_TMP ?? tmpdir(), "desktop-build-"));
// Never the release key, whatever the environment holds.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("TAURI_SIGNING_")),
);

try {
  // A shell command, because on Windows pnpm is a .cmd file.
  execSync("pnpm --filter @markdown-os/app build:desktop", { cwd: root, stdio: "inherit", env });

  const key = path.join(work, "update.key");
  execSync(`pnpm exec tauri signer generate --ci -p "" -w "${key}"`, {
    cwd: desktop,
    stdio: "ignore",
    env,
  });
  const port = await freePort();
  const config = {
    identifier: "com.markdownos.desktop.e2e",
    productName: "Markdown-OS E2E",
    mainBinaryName: "Markdown-OS E2E",
    plugins: {
      updater: {
        pubkey: readFileSync(`${key}.pub`, "utf8").trim(),
        endpoints: [`http://127.0.0.1:${port}/latest.json`],
        dangerousInsecureTransportProtocol: true,
      },
    },
  };
  const current = JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf8")).version;

  const binary = path.join(work, windows ? "current.exe" : "current");
  copyFileSync(cargoBuild(config), binary);
  let update: Record<string, string>;
  if (windows) {
    update = {
      current: installer(config, current, "current-setup.exe"),
      next: installer({ ...config, version: "99.0.0" }, "99.0.0", "next-setup.exe"),
    };
  } else {
    const next = path.join(work, "next");
    copyFileSync(cargoBuild({ ...config, version: "99.0.0" }), next);
    update = { current: binary, next };
  }

  const tests = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-concurrency=1",
      path.join(import.meta.dirname, "smoke.test.ts"),
      path.join(import.meta.dirname, "update.test.ts"),
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...env,
        MARKDOWN_OS_DESKTOP_BIN: binary,
        MARKDOWN_OS_E2E_UPDATE: JSON.stringify({ ...update, key, port, version: current }),
      },
    },
  );
  process.exitCode = tests.status ?? 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}

/** The debug binary with the test hooks, built with `config` merged into tauri.conf.json. */
function cargoBuild(config: object): string {
  const messages = execFileSync(
    "cargo",
    [
      "build",
      "-p",
      "markdown-os-desktop",
      "--features",
      "e2e,tauri/custom-protocol",
      "--message-format=json",
    ],
    {
      cwd: root,
      env: { ...env, TAURI_CONFIG: JSON.stringify(config) },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const binary = messages
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as { reason: string; executable?: string | null })
    .find((message) => message.reason === "compiler-artifact" && message.executable)?.executable;
  if (!binary) throw new Error("cargo did not report the desktop binary");
  return binary;
}

/** A debug NSIS installer of the app with its test hooks, copied to `name`. */
function installer(config: object, version: string, name: string): string {
  // A file: JSON on the command line would go through cmd.exe's quoting.
  const overrides = path.join(work, `${name}.json`);
  // No file associations: the installer would take .md files over from the real app.
  const test = { ...config, build: { beforeBuildCommand: "" }, bundle: { fileAssociations: [] } };
  writeFileSync(overrides, JSON.stringify(test));
  execSync(`pnpm exec tauri build --debug --bundles nsis --features e2e --config "${overrides}"`, {
    cwd: desktop,
    stdio: "inherit",
    env,
  });
  const dir = path.join(root, "target/debug/bundle/nsis");
  const built = readdirSync(dir).find((file) => file.includes(`_${version}_`));
  if (!built) throw new Error(`no NSIS installer for ${version} in ${dir}`);
  const target = path.join(work, name);
  copyFileSync(path.join(dir, built), target);
  return target;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
