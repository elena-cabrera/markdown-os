import { execFileSync } from "node:child_process";
import { test as setup } from "@playwright/test";

const ROOT = new URL("../..", import.meta.url);

setup("build the cli bundle and embed it in the markdown-os binary", () => {
  setup.setTimeout(300_000);
  const run = (command: string, args: string[]) =>
    execFileSync(command, args, { cwd: ROOT, stdio: "inherit" });
  run("pnpm", ["--filter", "@markdown-os/app", "build:cli"]);
  run("cargo", ["build", "--quiet", "-p", "markdown-os"]);
});
