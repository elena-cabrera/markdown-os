import { type ChildProcess, spawn } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

export interface SampleCli {
  url: string;
  stop(): Promise<void>;
}

/**
 * The `markdown-os` CLI serving a copy of `scripts/sample`, with `extra` files (path to content)
 * added. The binary is the one given on the command line, else the release build.
 */
export async function serveSample(extra: Record<string, string> = {}): Promise<SampleCli> {
  const work = await mkdtemp(join(tmpdir(), "markdown-os-capture-"));
  const folder = join(work, "tidepool");
  await cp(join(root, "site/scripts/sample"), folder, { recursive: true });
  for (const [path, content] of Object.entries(extra)) await writeFile(join(folder, path), content);
  const binary = process.argv[2] ?? join(root, "target/release/markdown-os");
  const child = spawn(binary, ["open", folder, "--port", "8790"], {
    env: { ...process.env, BROWSER: "true" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  return {
    url: await address(child),
    async stop() {
      child.kill();
      await rm(work, { recursive: true, force: true });
    },
  };
}

function address(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`markdown-os exited with ${code}`)));
    child.stdout?.on("data", (chunk: Buffer) => {
      const found = /at (http\S+)/.exec(String(chunk));
      if (found?.[1]) resolve(found[1]);
    });
  });
}
