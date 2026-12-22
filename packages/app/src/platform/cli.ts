/**
 * Platform for the editor served by the `markdown-os` command (crates/cli).
 *
 * The server inlines the boot payload as `window.__MDOS_BOOT__`. `markdown-os web` serves the
 * same bundle with a `browser` workspace, and then the IndexedDB platform does the work.
 * Requests are same-origin; the server's session cookie authorises them.
 */
import {
  type Boot,
  type Doc,
  type Platform,
  PlatformError,
  type PlatformErrorCode,
  type PlatformEvent,
} from "./types.ts";

const ERROR_CODES: readonly PlatformErrorCode[] = [
  "not-found",
  "exists",
  "conflict",
  "invalid-path",
  "not-utf8",
  "too-large",
  "unsupported",
  "io",
];

/** Image sources the webview can load directly. Anything else is a path in the workspace. */
const DIRECT_IMAGE = /^(https?:|data:image\/|blob:|\/\/)/i;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const EXTERNAL_LINK = /^(https?:|mailto:)/i;

export default async function createPlatform(): Promise<Platform> {
  const boot = window.__MDOS_BOOT__;
  if (!boot) {
    throw new PlatformError(
      "io",
      "This page has no workspace. Open the link that markdown-os printed in the terminal.",
    );
  }
  if (boot.workspace.kind !== "browser") return createCliPlatform(boot);
  // `markdown-os web`: the IndexedDB platform, loaded only then so that `open` does not download it.
  const { default: createWebPlatform } = await import("./web.ts");
  return createWebPlatform();
}

function createCliPlatform(boot: Boot): Platform {
  const docs = new OpenDocs(boot.doc?.path);
  const listFiles = () => request<string[]>("GET", "/api/files");
  const events = liveEvents(
    async () => docs.recheck(new Set(await listFiles())),
    (event) => {
      if (event.type === "doc-renamed") docs.rename(event.from, event.to);
    },
  );
  return {
    kind: "cli",
    boot: async () => boot,
    subscribe: events.subscribe,
    listFiles,
    readDoc: async (path) => docs.add(await request<Doc>("GET", `/api/doc?${query({ path })}`)),
    writeDoc: async (path, text, baseRevision) => {
      const body = { path, text, baseRevision };
      const { revision } = await request<{ revision: string }>("PUT", "/api/doc", body);
      docs.add({ path });
      return revision;
    },
    createDoc: async (path, text) =>
      docs.add(await request<Doc>("POST", "/api/doc", { path, text })),
    rename: async (from, to) => {
      await request<void>("POST", "/api/rename", { from, to });
      docs.rename(from, to);
    },
    deleteDoc: async (path) => {
      await request<void>("DELETE", `/api/doc?${query({ path })}`);
      docs.delete(path);
    },
    saveImage: async (docPath, name, data) => {
      const init = {
        method: "POST",
        headers: { "Content-Type": data.type || "application/octet-stream" },
        body: data,
      };
      const url = `/api/image?${query({ doc: docPath, name })}`;
      return (await send<{ src: string }>(url, init)).src;
    },
    imageUrl: (docPath, src) => {
      if (DIRECT_IMAGE.test(src)) return src;
      if (URL_SCHEME.test(src)) return "";
      return `/api/image?${query({ doc: docPath, src })}`;
    },
    openExternal: (url) => {
      if (EXTERNAL_LINK.test(url)) window.open(url, "_blank", "noopener,noreferrer");
    },
    exportPdf: async (suggestedName) => {
      // Browsers name the PDF after the page title.
      const title = document.title;
      document.title = suggestedName.replace(/\.pdf$/i, "");
      try {
        window.print();
      } finally {
        document.title = title;
      }
      // The print dialog does not say whether a PDF was saved, so this never claims one was.
      return false;
    },
    reveal: () => request<void>("POST", "/api/reveal"),
  };
}

/** The documents the editor has read or written: the ones whose changes it cares about. */
class OpenDocs {
  private readonly paths = new Set<string>();

  constructor(bootPath: string | undefined) {
    if (bootPath) this.paths.add(bootPath);
  }

  add<T extends { path: string }>(doc: T): T {
    this.paths.add(doc.path);
    return doc;
  }

  delete(path: string): void {
    this.paths.delete(path);
  }

  /** `from` may be a folder: the documents inside it move too. */
  rename(from: string, to: string): void {
    for (const path of [...this.paths]) {
      if (path === from || path.startsWith(`${from}/`)) {
        this.paths.delete(path);
        this.paths.add(to + path.slice(from.length));
      }
    }
  }

  /** The events that bring the editor up to date with `files`, the markdown files on disk. */
  recheck(files: Set<string>): PlatformEvent[] {
    const events: PlatformEvent[] = [...this.paths].map((path) =>
      files.has(path) ? { type: "doc-changed", path } : { type: "doc-removed", path },
    );
    events.push({ type: "files-changed" });
    return events;
  }
}

/**
 * One `EventSource` shared by all listeners, open while anyone listens. Events sent while the
 * connection was down are lost, so after a reconnect `recheck` supplies the events that matter.
 */
function liveEvents(
  recheck: () => Promise<PlatformEvent[]>,
  received: (event: PlatformEvent) => void,
) {
  const listeners = new Set<(event: PlatformEvent) => void>();
  let source: EventSource | null = null;
  let online: boolean | null = null;

  const emit = (event: PlatformEvent) => {
    for (const listener of listeners) listener(event);
  };
  const setOnline = (value: boolean) => {
    // Startup is silent: only losing the connection, and getting it back, are news.
    if (online === value || (online === null && value)) {
      online = value;
      return;
    }
    online = value;
    emit({ type: "connection", online: value });
    if (value) {
      recheck().then(
        (events) => events.forEach(emit),
        () => {}, // The server went away again; the next reconnect checks again.
      );
    }
  };
  const open = () => {
    source = new EventSource("/events");
    source.onopen = () => setOnline(true);
    source.onerror = () => setOnline(false);
    source.onmessage = (message: MessageEvent<string>) => {
      const event = parseEvent(message.data);
      if (!event) return;
      received(event);
      emit(event);
    };
  };

  return {
    subscribe(listener: (event: PlatformEvent) => void): () => void {
      listeners.add(listener);
      if (!source) open();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && source) {
          source.close();
          source = null;
          online = null;
        }
      };
    },
  };
}

function parseEvent(data: string): PlatformEvent | null {
  try {
    const event = JSON.parse(data) as PlatformEvent;
    switch (event.type) {
      case "doc-changed":
      case "doc-removed":
        return typeof event.path === "string" ? event : null;
      case "doc-renamed":
        return typeof event.from === "string" && typeof event.to === "string" ? event : null;
      case "files-changed":
        return event;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

function query(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  return send<T>(url, init);
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, credentials: "same-origin" });
  } catch {
    throw new PlatformError("io", "Cannot reach markdown-os. Is it still running in the terminal?");
  }
  if (!response.ok) throw await errorFrom(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

async function errorFrom(response: Response): Promise<PlatformError> {
  const text = await response.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { code?: unknown; message?: unknown };
    if (ERROR_CODES.includes(body.code as PlatformErrorCode) && typeof body.message === "string") {
      return new PlatformError(body.code as PlatformErrorCode, body.message);
    }
  } catch {
    // Not one of our JSON errors: the status says what happened.
  }
  switch (response.status) {
    case 403:
      return new PlatformError(
        "io",
        "This page lost access to markdown-os. Open the link printed in the terminal again.",
      );
    case 404:
      return new PlatformError("not-found", text || "Not found.");
    case 413:
      return new PlatformError("too-large", "The file is too large.");
    default:
      return new PlatformError("io", text || `The server answered ${response.status}.`);
  }
}
