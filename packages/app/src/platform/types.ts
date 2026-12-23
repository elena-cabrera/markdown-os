/**
 * Everything the app needs from the machine it runs on. Three implementations:
 *  - desktop.ts: Tauri commands and events (real files)
 *  - cli.ts: HTTP + server-sent events against the local `markdown-os` server (real files)
 *  - web.ts: IndexedDB in the browser
 *
 * Paths are workspace-relative POSIX paths unless stated otherwise.
 */
export type PlatformKind = "desktop" | "cli" | "web";
export type Os = "macos" | "windows" | "linux" | "other";

/** `empty`: nothing open. `file`: a single document. `folder`: a directory. `browser`: IndexedDB. */
export type WorkspaceKind = "empty" | "file" | "folder" | "browser";

export interface Workspace {
  kind: WorkspaceKind;
  /** Absolute path of the folder or file. Null for `empty` and `browser`. */
  location: string | null;
  /** The document of a `file` workspace. */
  file: string | null;
}

export interface Doc {
  path: string;
  /** Exact file content: BOM and line endings included. */
  text: string;
  /** Opaque version of the content on disk. */
  revision: string;
}

export interface Boot {
  workspace: Workspace;
  /** Sorted list of markdown files. Null when it still has to be requested with `listFiles`. */
  files: string[] | null;
  /** The document to show first, when it is already known. */
  doc: Doc | null;
  appVersion: string;
  os: Os;
  /** Desktop, after restarting into a new version: the folder's tabs that were open, in order. */
  tabs?: string[];
  /** With `tabs`: the one that was active. */
  active?: string | null;
}

/** What the app opens again once it has restarted into a new version. */
export interface Reopen {
  /** Absolute path of a file or folder the OS asked to open meanwhile, opened instead. */
  open: string | null;
  tabs: string[];
  active: string | null;
}

export type PlatformErrorCode =
  | "not-found"
  | "exists"
  | "conflict"
  | "invalid-path"
  | "not-utf8"
  | "too-large"
  | "unsupported"
  | "io";

export class PlatformError extends Error {
  readonly code: PlatformErrorCode;
  constructor(code: PlatformErrorCode, message: string) {
    super(message);
    this.name = "PlatformError";
    this.code = code;
  }
}

export type PlatformEvent =
  /** A document changed on disk, and not because of `writeDoc`. */
  | { type: "doc-changed"; path: string }
  | { type: "doc-removed"; path: string }
  /** Another program changed the case of a document's name (`Notes.md` to `notes.md`). */
  | { type: "doc-renamed"; from: string; to: string }
  /** Files were added, removed or renamed. */
  | { type: "files-changed" }
  /** The OS asked to open a file or folder. Save first, then call `openPath`. */
  | { type: "open-path"; path: string }
  /** A native menu item. */
  | { type: "menu"; command: "open" | "close-workspace" | "undo" | "redo" }
  /** The session is ending (Windows logoff or shutdown): write pending edits now, without asking. */
  | { type: "save-now" }
  /** The app wants to quit. Save, then call `finishClose`. */
  | { type: "close-requested" }
  /** Live sync with the local server went away or came back. */
  | { type: "connection"; online: boolean };

export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
}

export interface Platform {
  readonly kind: PlatformKind;

  boot(): Promise<Boot>;
  subscribe(listener: (event: PlatformEvent) => void): () => void;

  listFiles(): Promise<string[]>;
  readDoc(path: string): Promise<Doc>;
  /**
   * Write atomically. Fails with `conflict` when the file no longer matches `baseRevision`;
   * pass null to overwrite whatever is there. Returns the new revision.
   */
  writeDoc(path: string, text: string, baseRevision: string | null): Promise<string>;
  /** Fails with `exists`. Creates parent folders. */
  createDoc(path: string, text: string): Promise<Doc>;
  rename(from: string, to: string): Promise<void>;
  deleteDoc(path: string): Promise<void>;

  /** Store an image for `docPath` and return the `src` to put in the markdown. */
  saveImage(docPath: string, name: string, data: Blob): Promise<string>;
  /** URL that displays `src` as seen from `docPath`. Synchronous: used while rendering. */
  imageUrl(docPath: string, src: string): string;

  openExternal(url: string): void;
  /**
   * Print or save as PDF. The caller has already put the printable document in the page
   * (see `@media print`). Resolves to true only when a PDF is known to be saved: false
   * when the user cancels, or when the print dialog cannot tell (web, CLI).
   */
  exportPdf(suggestedName: string): Promise<boolean>;

  /** Desktop: native picker. Resolves to an absolute path, or null when cancelled. */
  pickPath?(): Promise<string | null>;
  /** Desktop: replace the workspace. */
  openPath?(absolutePath: string): Promise<Boot>;
  closeWorkspace?(): Promise<Boot>;
  /** CLI: show the workspace in Finder / Explorer. */
  reveal?(): Promise<void>;
  /** Desktop: a newer release than the running one, or null. */
  checkForUpdate?(): Promise<{ version: string; url: string } | null>;
  /** Desktop: whether this copy can replace itself (not when it runs from a disk image). */
  canInstallUpdate?(): Promise<boolean>;
  /**
   * Desktop: downloads the newest version and checks its signature. `progress` gets the
   * percentage done, or null when the size is unknown.
   */
  downloadUpdate?(progress: (percent: number | null) => void): Promise<void>;
  /**
   * Desktop: installs the downloaded version and restarts into it. Resolves while the app quits;
   * rejects when nothing was installed.
   */
  installUpdate?(reopen: Reopen): Promise<void>;
  /** Desktop: the first frame is painted, the window can be shown. */
  ready?(): void;
  /** Desktop: the title bar is dark (true) or light (false), or follows the system (null). */
  windowTheme?(dark: boolean | null): void;
  /** Desktop: whether the editor can undo and redo, for the native Edit and context menus. */
  undoState?(state: UndoState): void;
  /** Desktop: answer to `close-requested`. False keeps the app open: the user stayed. */
  finishClose?(quit: boolean): void;
  /**
   * Desktop: a markdown file dropped while there is no folder to import it into. The shell
   * finds its path and answers with an `open-path` event.
   */
  openDropped?(file: File): void;
}
