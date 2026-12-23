#!/usr/bin/env node
// Serve a throwaway workspace with the `markdown-os` binary and run web-bench.mjs against it.
// Usage: node run-web-v2.mjs --binary <target/release/markdown-os> --work <scratch dir> [--port 8765] [...web-bench args]
// The workspace gets the files named by --fixtures, from --fixtures-dir (bench/fixtures by default).
// Build the binary after `pnpm --filter @markdown-os/app build:cli`: it embeds that bundle.
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const raw = process.argv.slice(2);
const args = parseArgs(raw, {
  port: "8765",
  fixtures: "doc-10k.md,doc-100k.md,doc-1m.md",
  "fixtures-dir": join(here, "fixtures"),
});
if (!args.binary || !args.work) {
  console.error("--binary and --work are required");
  process.exit(2);
}
const workspace = resolve(args.work, "workspace");
rmSync(workspace, { recursive: true, force: true });
mkdirSync(workspace, { recursive: true });
for (const f of args.fixtures.split(","))
  copyFileSync(join(args["fixtures-dir"], f), join(workspace, f));

const server = spawn(resolve(args.binary), ["open", workspace, "--port", args.port], {
  stdio: ["ignore", "pipe", "inherit"],
  env: { ...process.env, BROWSER: "true" },
});
const url = await new Promise((res, rej) => {
  server.stdout.on("data", (b) => {
    const m = b.toString().match(/ at (http:\/\/\S+)/);
    if (m) res(m[1]);
  });
  server.on("exit", (c) => rej(new Error(`server exited ${c}`)));
});
console.error("server ready", url, "workspace", workspace);

const passthrough = [];
for (let i = 0; i < raw.length; i++) {
  if (["--binary", "--work", "--port"].includes(raw[i])) {
    i++;
    continue;
  }
  passthrough.push(raw[i]);
}
const bench = spawn(
  process.execPath,
  [
    join(here, "web-bench.mjs"),
    "--adapter",
    "adapters/v2.mjs",
    "--url",
    url,
    "--workspace",
    workspace,
    ...passthrough,
  ],
  { stdio: "inherit" },
);
const code = await new Promise((r) => bench.on("exit", r));
server.kill("SIGTERM");
process.exit(code ?? 1);
