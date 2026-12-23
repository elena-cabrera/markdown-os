import { isMarkdownPath, isWithin, movedPath } from "../lib/paths.ts";
import { detectOs } from "../lib/shortcuts.ts";
import { treeOrder } from "../lib/tree.ts";
import { type Boot, type Doc, type Platform, PlatformError, type PlatformEvent } from "./types.ts";
import { type FileRecord, nextRevision, openDatabase, transact } from "./web/db.ts";

const WELCOME_PATH = "Welcome.md";
const WELCOME_TEXT = `# Welcome to Markdown-OS Web

This free web workspace saves markdown files in this browser.

- Create files from the sidebar
- Edit with the same Markdown-OS WYSIWYG editor
- Export PDFs from the actions menu

Your local CLI and desktop app still save directly to your filesystem.
`;

/** Other tabs of the same origin hear about writes on this channel. */
const CHANNEL_NAME = "markdown-os-web";

/** Workspace-relative path with `\` turned into `/` and empty segments dropped; rejects `..`. */
export function normalizeWebPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length === 0 || parts.includes("..")) {
    throw new PlatformError("invalid-path", "Path must stay inside the web workspace.");
  }
  return parts.join("/");
}

function markdownPath(path: string): string {
  const normalized = normalizeWebPath(path);
  if (!isMarkdownPath(normalized)) {
    throw new PlatformError("invalid-path", "Web workspace files must end with .md or .markdown.");
  }
  return normalized;
}

function record(path: string, content: string, previous?: FileRecord): FileRecord {
  return {
    ...previous,
    path,
    content,
    updatedAt: nextRevision(previous?.updatedAt),
    storageStatus: "browser",
    readOnly: false,
  };
}

async function dataUrl(data: Blob): Promise<string> {
  const bytes = new Uint8Array(await data.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return `data:${data.type || "image/png"};base64,${btoa(binary)}`;
}

/** Documents in this browser's IndexedDB. Images are embedded in the markdown as data: URLs. */
export class WebPlatform implements Platform {
  readonly kind = "web";
  private database: Promise<IDBDatabase> | null = null;
  private readonly listeners = new Set<(event: PlatformEvent) => void>();
  private readonly channel: BroadcastChannel;

  constructor(private readonly factory: IDBFactory) {
    this.channel = new BroadcastChannel(CHANNEL_NAME);
    this.channel.onmessage = (message: MessageEvent<PlatformEvent>) => {
      for (const listener of this.listeners) listener(message.data);
    };
  }

  private db(): Promise<IDBDatabase> {
    this.database ??= openDatabase(this.factory);
    return this.database;
  }

  private broadcast(...events: PlatformEvent[]): void {
    for (const event of events) this.channel.postMessage(event);
  }

  async boot(): Promise<Boot> {
    const db = await this.db();
    await transact(db, "readwrite", (store) => {
      const count = store.count();
      count.onsuccess = () => {
        if (count.result === 0) store.put(record(WELCOME_PATH, WELCOME_TEXT));
      };
      return () => undefined;
    });
    return {
      workspace: { kind: "browser", location: null, file: null },
      files: await this.listFiles(),
      doc: null,
      appVersion: __APP_VERSION__,
      os: detectOs(navigator.platform ?? "", navigator.userAgent),
    };
  }

  subscribe(listener: (event: PlatformEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async listFiles(): Promise<string[]> {
    const keys = await transact(await this.db(), "readonly", (store) => {
      const request = store.getAllKeys();
      return () => request.result;
    });
    return treeOrder(keys.map(String).filter(isMarkdownPath));
  }

  async readDoc(path: string): Promise<Doc> {
    const key = normalizeWebPath(path);
    const found = await transact(await this.db(), "readonly", (store) => {
      const request = store.get(key);
      return () => request.result as FileRecord | undefined;
    });
    if (!found) throw new PlatformError("not-found", `File does not exist: ${key}`);
    return { path: key, text: found.content, revision: found.updatedAt ?? "" };
  }

  async writeDoc(path: string, text: string, baseRevision: string | null): Promise<string> {
    const key = normalizeWebPath(path);
    let created = false;
    const revision = await transact(await this.db(), "readwrite", (store, fail) => {
      let written: FileRecord | null = null;
      const request = store.get(key);
      request.onsuccess = () => {
        const existing = request.result as FileRecord | undefined;
        if (baseRevision !== null && !existing) {
          fail(new PlatformError("not-found", `File does not exist: ${key}`));
        } else if (baseRevision !== null && existing?.updatedAt !== baseRevision) {
          fail(new PlatformError("conflict", `File changed since it was read: ${key}`));
        } else {
          created = !existing;
          written = record(key, text, existing);
          store.put(written);
        }
      };
      return () => (written as FileRecord | null)?.updatedAt ?? "";
    });
    this.broadcast({ type: "doc-changed", path: key });
    if (created) this.broadcast({ type: "files-changed" });
    return revision;
  }

  async createDoc(path: string, text: string): Promise<Doc> {
    const key = markdownPath(path);
    const created = await transact(await this.db(), "readwrite", (store, fail) => {
      const fresh = record(key, text);
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result) fail(new PlatformError("exists", `File already exists: ${key}`));
        else store.put(fresh);
      };
      return () => fresh;
    });
    this.broadcast({ type: "files-changed" });
    return { path: key, text, revision: created.updatedAt };
  }

  async rename(from: string, to: string): Promise<void> {
    const source = normalizeWebPath(from);
    const target = normalizeWebPath(to);
    const moved = await transact(await this.db(), "readwrite", (store, fail) => {
      const removed: string[] = [];
      const request = store.getAll();
      request.onsuccess = () => {
        const records = request.result as FileRecord[];
        const matching = records.filter((item) => isWithin(item.path, source));
        const isFile = matching.length === 1 && matching[0]?.path === source;
        if (matching.length === 0) {
          fail(new PlatformError("not-found", `Path does not exist: ${source}`));
        } else if (isFile && !isMarkdownPath(target)) {
          fail(
            new PlatformError(
              "invalid-path",
              "Web workspace files must end with .md or .markdown.",
            ),
          );
        } else if (
          records.some((item) => isWithin(item.path, target) && !matching.includes(item))
        ) {
          fail(new PlatformError("exists", `Destination already exists: ${target}`));
        } else {
          for (const item of matching) {
            store.delete(item.path);
            removed.push(item.path);
          }
          // The content is unchanged, so the revision is too: open tabs keep saving to the new path.
          for (const item of matching) {
            store.put({ ...item, path: movedPath(item.path, source, target) });
          }
        }
      };
      return () => removed;
    });
    this.broadcast(...moved.map((path): PlatformEvent => ({ type: "doc-removed", path })), {
      type: "files-changed",
    });
  }

  async deleteDoc(path: string): Promise<void> {
    const key = normalizeWebPath(path);
    await transact(await this.db(), "readwrite", (store, fail) => {
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result) store.delete(key);
        else fail(new PlatformError("not-found", `File does not exist: ${key}`));
      };
      return () => undefined;
    });
    this.broadcast({ type: "doc-removed", path: key }, { type: "files-changed" });
  }

  saveImage(_docPath: string, _name: string, data: Blob): Promise<string> {
    return dataUrl(data);
  }

  imageUrl(_docPath: string, src: string): string {
    return src;
  }

  openExternal(url: string): void {
    window.open(url, "_blank", "noopener,noreferrer");
  }

  /**
   * The browser's print dialog, which offers "Save as PDF". Its file name comes from the title.
   * The dialog does not say whether a PDF was saved, so this never claims one was.
   */
  async exportPdf(suggestedName: string): Promise<boolean> {
    const title = document.title;
    document.title = suggestedName.replace(/\.pdf$/i, "");
    try {
      window.print();
    } finally {
      document.title = title;
    }
    return false;
  }
}

export default function createPlatform(): Platform {
  return new WebPlatform(indexedDB);
}
