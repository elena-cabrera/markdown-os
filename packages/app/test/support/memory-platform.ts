import {
  type Boot,
  type Doc,
  type Platform,
  PlatformError,
  type PlatformEvent,
  type Workspace,
} from "../../src/platform/types.ts";

/** Platform over an in-memory folder. Tests change "disk" behind the app's back with `external*`. */
export class MemoryPlatform implements Platform {
  readonly kind = "desktop";
  readonly files = new Map<string, { text: string; revision: string }>();
  readonly writes: { path: string; text: string; base: string | null }[] = [];
  /** Set to make the next writeDoc wait until `release()` is called. */
  holdWrites = false;
  failWrites: PlatformError | null = null;
  private held: (() => void)[] = [];
  private counter = 0;
  private readonly listeners = new Set<(event: PlatformEvent) => void>();

  constructor(
    initial: Record<string, string> = {},
    private readonly workspace: Workspace = { kind: "folder", location: "/w", file: null },
  ) {
    for (const [path, text] of Object.entries(initial)) this.put(path, text);
  }

  private put(path: string, text: string): string {
    const revision = `r${++this.counter}`;
    this.files.set(path, { text, revision });
    return revision;
  }

  text(path: string): string | undefined {
    return this.files.get(path)?.text;
  }

  emit(event: PlatformEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  externalWrite(path: string, text: string): void {
    this.put(path, text);
  }

  externalDelete(path: string): void {
    this.files.delete(path);
  }

  release(): void {
    const waiting = this.held;
    this.held = [];
    for (const resume of waiting) resume();
  }

  async boot(): Promise<Boot> {
    return {
      workspace: this.workspace,
      files: [...this.files.keys()],
      doc: null,
      appVersion: "2.0.0",
      os: "macos",
    };
  }

  subscribe(listener: (event: PlatformEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async listFiles(): Promise<string[]> {
    return [...this.files.keys()];
  }

  async readDoc(path: string): Promise<Doc> {
    const file = this.files.get(path);
    if (!file) throw new PlatformError("not-found", `File does not exist: ${path}`);
    return { path, text: file.text, revision: file.revision };
  }

  async writeDoc(path: string, text: string, base: string | null): Promise<string> {
    if (this.holdWrites) await new Promise<void>((resume) => this.held.push(resume));
    if (this.failWrites) throw this.failWrites;
    const file = this.files.get(path);
    if (base !== null && !file) throw new PlatformError("not-found", path);
    if (base !== null && file?.revision !== base) throw new PlatformError("conflict", path);
    this.writes.push({ path, text, base });
    return this.put(path, text);
  }

  async createDoc(path: string, text: string): Promise<Doc> {
    if (this.files.has(path)) throw new PlatformError("exists", `File already exists: ${path}`);
    return { path, text, revision: this.put(path, text) };
  }

  async rename(from: string, to: string): Promise<void> {
    if (this.files.has(to)) throw new PlatformError("exists", `Destination already exists: ${to}`);
    for (const [path, file] of [...this.files]) {
      if (path === from || path.startsWith(`${from}/`)) {
        this.files.delete(path);
        this.files.set(to + path.slice(from.length), file);
      }
    }
  }

  async deleteDoc(path: string): Promise<void> {
    if (!this.files.delete(path)) throw new PlatformError("not-found", path);
  }

  async saveImage(_docPath: string, name: string): Promise<string> {
    return `images/${name}`;
  }

  imageUrl(_docPath: string, src: string): string {
    return src;
  }

  openExternal(): void {}

  async exportPdf(): Promise<boolean> {
    return true;
  }
}
