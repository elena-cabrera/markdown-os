/**
 * Drives the desktop binary built with the `e2e` feature: one JSON request per stdin line,
 * `E2E <id> <json>` answers on stdout (apps/desktop/src-tauri/src/e2e.rs).
 */
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import readline from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const TIMEOUT_MS = 10_000;
/** The first web view on a fresh CI machine takes 7 to 11 s to start, later ones 1 to 5 s. */
const LAUNCH_TIMEOUT_MS = 60_000;

export class DesktopApp {
  private nextId = 0;
  private readonly answers = new Map<number, (json: string) => void>();
  /** Resolves with the exit code once the process is gone. */
  readonly exited: Promise<number | null>;

  private readonly child: ChildProcessWithoutNullStreams;

  private constructor(child: ChildProcessWithoutNullStreams) {
    this.child = child;
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      const match = /^E2E (\d+) (.*)$/.exec(line);
      if (match) this.answers.get(Number(match[1]))?.(match[2] ?? "null");
    });
    this.exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  }

  static async launch(binary: string, args: string[], env: Record<string, string> = {}) {
    const child = spawn(binary, args, { env: { ...process.env, ...env } });
    child.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk));
    const app = new DesktopApp(child);
    try {
      await app.waitFor(
        "document.documentElement.classList.contains('booting') === false",
        LAUNCH_TIMEOUT_MS,
      );
    } catch (error) {
      app.kill();
      throw error;
    }
    return app;
  }

  /** The JSON value of `expression` in the page. */
  async eval<T>(expression: string, timeoutMs = TIMEOUT_MS): Promise<T> {
    const id = ++this.nextId;
    const script = `(() => { try { return JSON.stringify({ ok: (${expression}) }); } catch (e) { return JSON.stringify({ error: String(e) }); } })()`;
    const answer = new Promise<string>((resolve) => this.answers.set(id, resolve));
    this.child.stdin.write(`${JSON.stringify({ id, eval: script })}\n`);
    const json = await Promise.race([answer, sleep(timeoutMs).then(() => null)]);
    this.answers.delete(id);
    if (json === null) throw new Error(`No answer to: ${expression}`);
    // The shell hands back the script's value as JSON: a string holding our JSON.
    const result = JSON.parse(JSON.parse(json) as string) as { ok?: T; error?: string };
    if (result.error) throw new Error(`${expression}: ${result.error}`);
    return result.ok as T;
  }

  /** Polls until `expression` is truthy in the page. */
  async waitFor(expression: string, timeoutMs = TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      // A page that is still loading drops scripts: ask again rather than wait long.
      const value = await this.eval<unknown>(expression, 1000).catch(() => false);
      if (value) return;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${expression}`);
      await sleep(100);
    }
  }

  /** Hides the window, as closing it does on macOS. */
  async hide(): Promise<void> {
    await this.request({ hide: true });
  }

  /** Whether Edit › Undo and Redo are enabled (macOS menu bar). */
  async undoMenu(): Promise<[boolean, boolean]> {
    return JSON.parse(await this.request({ undoMenu: true })) as [boolean, boolean];
  }

  private async request(fields: Record<string, unknown>): Promise<string> {
    const id = ++this.nextId;
    const answer = new Promise<string>((resolve) => this.answers.set(id, resolve));
    this.child.stdin.write(`${JSON.stringify({ id, ...fields })}\n`);
    const json = await Promise.race([answer, sleep(TIMEOUT_MS).then(() => null)]);
    this.answers.delete(id);
    if (json === null) throw new Error(`No answer to: ${JSON.stringify(fields)}`);
    return json;
  }

  /** Quits the way Cmd+Q does on macOS and the close button does on Windows. */
  async quit(): Promise<number | null> {
    this.requestQuit();
    return Promise.race([this.exited, sleep(TIMEOUT_MS).then(() => this.kill())]);
  }

  /** Asks to quit without waiting: the page may ask the user first. */
  requestQuit(): void {
    this.child.stdin.write(`${JSON.stringify({ id: ++this.nextId, quit: true })}\n`);
  }

  kill(): null {
    this.child.kill("SIGKILL");
    return null;
  }
}

/** Puts the caret at the end of the editor paragraph containing `text` and types `typed`. */
export function typeAfter(text: string, typed: string): string {
  return `(() => {
    const block = [...document.querySelectorAll(".ProseMirror p")].find((p) => p.textContent.includes(${JSON.stringify(text)}));
    if (!block) return false;
    document.querySelector(".ProseMirror").focus();
    const range = document.createRange();
    range.selectNodeContents(block);
    range.collapse(false);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand("insertText", false, ${JSON.stringify(typed)});
  })()`;
}

export function statusText(): string {
  return `document.querySelector("[role=status]")?.textContent ?? ""`;
}
