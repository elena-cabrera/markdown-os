/**
 * Drives the desktop binary built with the `e2e` feature: one JSON request per line,
 * `E2E <id> <json>` answers (apps/desktop/src-tauri/src/e2e.rs). Over stdin and stdout for a
 * binary the suite starts; over a socket for an app started by `open` or an installer, which
 * connects to an `E2EListener`.
 */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import type { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

const TIMEOUT_MS = 10_000;
/** The first web view on a fresh CI machine takes 7 to 11 s to start, later ones 1 to 5 s. */
const LAUNCH_TIMEOUT_MS = 60_000;

/**
 * `promise`, or what `late` gives after `ms`. The timer ends with the promise: one left running
 * would keep the suite from exiting.
 */
export async function within<T, L>(promise: Promise<T>, ms: number, late: () => L): Promise<T | L> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    return await Promise.race([promise, timeout.then(late)]);
  } finally {
    clearTimeout(timer);
  }
}

export class DesktopApp {
  private nextId = 0;
  private readonly answers = new Map<number, (json: string) => void>();
  /** Resolves with the exit code once the process is gone (null when it is not known). */
  readonly exited: Promise<number | null>;

  private readonly write: (line: string) => void;
  /** Ends the app at once. */
  readonly kill: () => null;

  private constructor(
    write: (line: string) => void,
    lines: readline.Interface,
    exited: Promise<number | null>,
    kill: () => null,
  ) {
    this.write = write;
    this.kill = kill;
    lines.on("line", (line) => {
      const match = /^E2E (\d+) (.*)$/.exec(line);
      if (match) this.answers.get(Number(match[1]))?.(match[2] ?? "null");
    });
    this.exited = exited;
  }

  static async launch(binary: string, args: string[], env: Record<string, string> = {}) {
    const child = spawn(binary, args, { env: { ...process.env, ...env } });
    child.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk));
    const app = new DesktopApp(
      (line) => child.stdin.write(line),
      readline.createInterface({ input: child.stdout }),
      new Promise((resolve) => child.on("exit", (code) => resolve(code))),
      () => {
        child.kill("SIGKILL");
        return null;
      },
    );
    await app.booted();
    return app;
  }

  /** Waits for the page's first frame; kills the app if it never comes. */
  async booted(): Promise<void> {
    try {
      await this.waitFor(
        "document.documentElement.classList.contains('booting') === false",
        LAUNCH_TIMEOUT_MS,
      );
    } catch (error) {
      this.kill();
      throw error;
    }
  }

  /** The JSON value of `expression` in the page. */
  async eval<T>(expression: string, timeoutMs = TIMEOUT_MS): Promise<T> {
    const id = ++this.nextId;
    const script = `(() => { try { return JSON.stringify({ ok: (${expression}) }); } catch (e) { return JSON.stringify({ error: String(e) }); } })()`;
    const answer = new Promise<string>((resolve) => this.answers.set(id, resolve));
    this.write(`${JSON.stringify({ id, eval: script })}\n`);
    const json = await within(answer, timeoutMs, () => null);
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
    this.write(`${JSON.stringify({ id, ...fields })}\n`);
    const json = await within(answer, TIMEOUT_MS, () => null);
    this.answers.delete(id);
    if (json === null) throw new Error(`No answer to: ${JSON.stringify(fields)}`);
    return json;
  }

  /** Quits the way Cmd+Q does on macOS and the close button does on Windows. */
  async quit(): Promise<number | null> {
    this.requestQuit();
    return within(this.exited, TIMEOUT_MS, () => this.kill());
  }

  /** Asks to quit without waiting: the page may ask the user first. */
  requestQuit(): void {
    this.write(`${JSON.stringify({ id: ++this.nextId, quit: true })}\n`);
  }

  /** An app that connected to `listener`, once its page has painted. */
  static async connected(socket: net.Socket, lines: readline.Interface, pid: number) {
    const app = new DesktopApp(
      (line) => socket.write(line),
      lines,
      new Promise((resolve) => socket.on("close", () => resolve(null))),
      () => {
        // Once it is gone, its pid may belong to another process.
        if (socket.closed) return null;
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Gone already.
        }
        socket.destroy();
        return null;
      },
    );
    await app.booted();
    return app;
  }
}

/** What an app says when it connects. */
export interface Hello {
  pid: number;
  version: string;
  exe: string;
}

/**
 * Apps of the e2e identifier connect here instead of using stdio, for as long as it listens: it
 * names its port in `e2e-port` in their cache folder.
 */
export class E2EListener {
  private readonly server = net.createServer();
  private readonly waiting: ((app: { app: DesktopApp; hello: Hello }) => void)[] = [];
  private readonly arrived: { app: DesktopApp; hello: Hello }[] = [];

  private readonly portFile: string;

  private constructor(portFile: string) {
    this.portFile = portFile;
    this.server.on("connection", (socket) => {
      const lines = readline.createInterface({ input: socket as Readable });
      // Windows resets the connection of a process that ends; `close` follows, which is `exited`.
      lines.on("error", () => {});
      lines.once("line", (first) => {
        const match = /^E2E hello (.*)$/.exec(first);
        if (!match) return socket.destroy();
        const hello = JSON.parse(match[1] ?? "{}") as Hello;
        void DesktopApp.connected(socket, lines, hello.pid).then((app) => {
          const next = this.waiting.shift();
          if (next) next({ app, hello });
          else this.arrived.push({ app, hello });
        });
      });
    });
  }

  static async start(cacheDir: string): Promise<E2EListener> {
    const listener = new E2EListener(path.join(cacheDir, "e2e-port"));
    await new Promise<void>((resolve) => listener.server.listen(0, "127.0.0.1", resolve));
    const { port } = listener.server.address() as net.AddressInfo;
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(listener.portFile, String(port));
    return listener;
  }

  /** The next app to connect and paint, within `timeoutMs`; `what` says what is awaited. */
  async next(
    what: string,
    timeoutMs = LAUNCH_TIMEOUT_MS,
  ): Promise<{ app: DesktopApp; hello: Hello }> {
    const ready = this.arrived.shift();
    if (ready) return ready;
    let resolve!: (app: { app: DesktopApp; hello: Hello }) => void;
    const connected = new Promise<{ app: DesktopApp; hello: Hello }>((done) => {
      resolve = done;
      this.waiting.push(done);
    });
    return within(connected, timeoutMs, () => {
      this.waiting.splice(this.waiting.indexOf(resolve), 1);
      throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`);
    });
  }

  close(): void {
    rmSync(this.portFile, { force: true });
    this.server.close();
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
