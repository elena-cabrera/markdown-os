import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base } from "@playwright/test";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const CLI_BINARY = join(
  ROOT,
  "target/debug",
  process.platform === "win32" ? "markdown-os.exe" : "markdown-os",
);

/** A folder of real files on disk. */
export class Folder {
  constructor(readonly root: string) {}

  path(rel: string): string {
    return join(this.root, rel);
  }

  write(rel: string, content: string | Buffer): void {
    mkdirSync(dirname(this.path(rel)), { recursive: true });
    writeFileSync(this.path(rel), content);
  }

  /** Exact bytes, as a string: CRLF and BOM included. */
  read(rel: string): string {
    return readFileSync(this.path(rel), "utf8");
  }
}

export interface Served {
  /** The address the command printed, with its access token. */
  url: string;
  output: () => string;
}

async function serve(args: string[]): Promise<{ served: Served; child: ChildProcess }> {
  // BROWSER is the program the command opens the address with; `true` opens nothing.
  const child = spawn(CLI_BINARY, args, { env: { ...process.env, BROWSER: "true" } });
  let output = "";
  const url = await new Promise<string>((resolve, reject) => {
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const found = / at (http:\/\/\S+)/.exec(output);
      if (found?.[1]) resolve(found[1]);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => reject(new Error(`markdown-os exited (${code}): ${output}`)));
  });
  return { served: { url, output: () => output }, child };
}

/** `folder`: a temporary workspace. `open(target)`: runs `markdown-os open` on it. */
export const test = base.extend<{
  folder: Folder;
  open: (target?: string) => Promise<Served>;
}>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a fixture uses from this pattern.
  folder: async ({}, use, testInfo) => {
    const root = testInfo.outputPath("workspace");
    mkdirSync(root, { recursive: true });
    await use(new Folder(root));
  },
  open: async ({ folder }, use, testInfo) => {
    const children: ChildProcess[] = [];
    await use(async (target = ".") => {
      const port = String(8800 + testInfo.workerIndex * 40 + children.length);
      const { served, child } = await serve(["open", folder.path(target), "--port", port]);
      children.push(child);
      return served;
    });
    for (const child of children) child.kill();
  },
});

export { expect } from "@playwright/test";
