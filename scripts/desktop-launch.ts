import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

const LAUNCHES = 5;
const TIMEOUT_MS = 60_000;

/**
 * Starts the app that ships, which nothing else does: the smoke tests build their own with test
 * hooks. Prints how long each launch took to a painted window. Only an app that shows none fails.
 */
export async function checkStarts(executable: string): Promise<void> {
  const times: number[] = [];
  for (let i = 0; i < LAUNCHES; i++) times.push(await launch(executable));
  console.log(`Launch to a painted window: ${times.map((ms) => `${ms} ms`).join(", ")}`);
}

/** Milliseconds from starting the process to its first painted window. */
async function launch(executable: string): Promise<number> {
  // On macOS a home of its own, so it never meets an installed app. It holds a socket, whose
  // path has at most 104 bytes: too few for the temporary folder.
  const mac = process.platform === "darwin";
  const home = mkdtempSync(mac ? "/tmp/mdos-" : join(tmpdir(), "mdos-"));
  const started = Date.now();
  const app = spawn(executable, [], {
    env: { ...process.env, MARKDOWN_OS_BENCH: "1", ...(mac && { HOME: home }) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(app, "exit");
  try {
    return await Promise.race([
      readyTime(app.stdout).then((ready) => ready - started),
      exited.then(([code]) => fail(`${executable} exited with ${code} before its window`)),
      sleep(TIMEOUT_MS, null, { ref: false }).then(() =>
        fail(`${executable} showed no window in ${TIMEOUT_MS} ms`),
      ),
    ]);
  } finally {
    app.kill();
    await exited;
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  }
}

/** When the window was painted, in epoch milliseconds, as the app reports it. */
function readyTime(output: Readable): Promise<number> {
  return new Promise((resolve) => {
    let text = "";
    output.on("data", (chunk: Buffer) => {
      text += chunk;
      const ready = /BENCH_READY (\d+)/.exec(text)?.[1];
      if (ready) resolve(Number(ready));
    });
  });
}

function fail(message: string): never {
  throw new Error(message);
}
