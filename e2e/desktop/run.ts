/**
 * `pnpm test:desktop`: builds the page and the desktop binary with its test hooks, under an
 * identifier of its own so it never meets an installed Markdown-OS, then runs the smoke tests.
 */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const run = (command: string, args: string[], env: NodeJS.ProcessEnv = process.env) =>
  execFileSync(command, args, {
    cwd: root,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

run("pnpm", ["--filter", "@markdown-os/app", "build:desktop"]);

const config = { identifier: "com.markdownos.desktop.e2e", productName: "Markdown-OS E2E" };
const messages = run(
  "cargo",
  [
    "build",
    "-p",
    "markdown-os-desktop",
    "--features",
    "e2e,tauri/custom-protocol",
    "--message-format=json",
  ],
  { ...process.env, TAURI_CONFIG: JSON.stringify(config) },
);
const binary = messages
  .split("\n")
  .filter((line) => line.startsWith("{"))
  .map((line) => JSON.parse(line) as { reason: string; executable?: string | null })
  .find((message) => message.reason === "compiler-artifact" && message.executable)?.executable;
if (!binary) throw new Error("cargo did not report the desktop binary");

const tests = spawnSync(
  process.execPath,
  ["--test", "--test-concurrency=1", path.join(import.meta.dirname, "smoke.test.ts")],
  { cwd: root, stdio: "inherit", env: { ...process.env, MARKDOWN_OS_DESKTOP_BIN: binary } },
);
process.exit(tests.status ?? 1);
