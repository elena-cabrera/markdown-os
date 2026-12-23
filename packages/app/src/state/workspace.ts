import type { DocSession, MarkdownEditor } from "@markdown-os/editor";
import { batch, computed, signal } from "@preact/signals";
import { pastedImageName } from "../lib/file-names.ts";
import {
  basename,
  dirname,
  hasNoStem,
  isMarkdownPath,
  isWithin,
  joinPath,
  movedPath,
  renameError,
  withMarkdownExtension,
} from "../lib/paths.ts";
import { treeOrder } from "../lib/tree.ts";
import {
  type Boot,
  type Doc,
  type Os,
  type Platform,
  PlatformError,
  type PlatformEvent,
  type Reopen,
  type Workspace as WorkspaceInfo,
} from "../platform/types.ts";
import { OpenDoc } from "./open-doc.ts";
import type { SaverTiming } from "./saver.ts";
import type { StatusStore } from "./status.ts";

export const MAX_TABS = 15;

export type ConflictChoice = "save" | "discard" | "cancel";

/** Questions the workspace asks the user. The UI answers them with dialogs. */
export interface WorkspacePrompts {
  /** "File Modified Externally": disk changed under unsaved edits. */
  conflict(doc: OpenDoc): Promise<ConflictChoice>;
  /** "External Change Detected" on the active document. Resolves true to reload. */
  reloadExternal(doc: OpenDoc): Promise<boolean>;
  closeDirty(doc: OpenDoc): Promise<ConflictChoice>;
  /** The file was deleted on disk; write it again with the unsaved edits? */
  recreateDeleted(doc: OpenDoc): Promise<boolean>;
  /** Some edits could not be saved. Leave anyway? */
  leaveUnsaved(): Promise<boolean>;
  /** An imported file has the name of an existing one. Replace it? */
  replaceExisting(path: string): Promise<boolean>;
  /** With one file open, an imported file can only replace its text. Do that? */
  replaceOpen(path: string, imported: string): Promise<boolean>;
  /** Resolves once the user has closed it. */
  error(title: string, message: string): Promise<void>;
}

/** The address bar and window title. */
export interface PageLocation {
  fileParam(): string | null;
  setFileParam(path: string | null): void;
  setTitle(title: string): void;
}

export type WorkspaceEditor = Pick<
  MarkdownEditor,
  "createSession" | "show" | "markdown" | "applyExternal" | "on" | "run"
>;

export interface WorkspaceDeps {
  platform: Platform;
  editor: WorkspaceEditor;
  prompts: WorkspacePrompts;
  status: StatusStore;
  location: PageLocation;
  timing?: SaverTiming;
}

const EMPTY: WorkspaceInfo = { kind: "empty", location: null, file: null };
const APP_TITLE = "Markdown-OS";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isPlatformError(error: unknown, code: PlatformError["code"]): boolean {
  return error instanceof PlatformError && error.code === code;
}

/** Open workspace, its files, its tabs, and the saving of every open document. */
export class Workspace {
  readonly info = signal<WorkspaceInfo>(EMPTY);
  readonly files = signal<string[]>([]);
  readonly tabs = signal<OpenDoc[]>([]);
  readonly active = signal<OpenDoc | null>(null);
  /** The first screen has content. */
  readonly ready = signal(false);
  /** A document is being read for a new tab. */
  readonly loading = signal(false);
  readonly appVersion = signal("");
  readonly os = signal<Os>("other");

  readonly hasTabs = computed(() => {
    const kind = this.info.value.kind;
    return kind === "folder" || kind === "browser";
  });

  private readonly status: StatusStore;
  private applyingExternal = false;
  private activation = 0;
  private imageCounter = 0;
  /** Workspace switches run one after another: several files opened at once arrive together. */
  private switching: Promise<void> = Promise.resolve();
  /** Counts the user's edits to any document. */
  edits = 0;
  /** See `hold`. */
  private held = false;
  private heldOpen: string | null = null;
  /** Images being stored; each lands in its document once stored. */
  private readonly uploads = new Set<Promise<string>>();

  constructor(private readonly deps: WorkspaceDeps) {
    this.status = deps.status;
    deps.editor.on("change", (session) => this.edited(session));
  }

  get savedText(): string {
    return this.info.value.kind === "browser" ? "Stored in browser" : "Saved";
  }

  async start(): Promise<void> {
    const boot = await this.deps.platform.boot();
    batch(() => {
      this.appVersion.value = boot.appVersion;
      this.os.value = boot.os;
    });
    await this.load(boot);
  }

  /** Replace everything with the workspace in `boot`. Unsaved edits must have been handled. */
  async load(boot: Boot): Promise<void> {
    for (const doc of this.tabs.value) doc.saver.cancel();
    this.deps.editor.show(null);
    const { kind } = boot.workspace;
    const files =
      kind === "folder" || kind === "browser"
        ? treeOrder(boot.files ?? (await this.deps.platform.listFiles()))
        : [];
    batch(() => {
      this.info.value = boot.workspace;
      this.files.value = files;
      this.tabs.value = [];
      this.active.value = null;
    });

    const first = this.firstPath(boot, files);
    const reopened = (boot.tabs ?? []).filter((path) => files.includes(path));
    if (reopened.length > 0) {
      for (const path of reopened) await this.open(path);
      const active = boot.active ? this.find(boot.active) : undefined;
      if (active) await this.activate(active);
    } else if (first) {
      await this.open(first, boot.doc?.path === first ? boot.doc : undefined);
    } else {
      this.showNothing();
    }
    this.ready.value = true;
  }

  private firstPath(boot: Boot, files: string[]): string | null {
    const { kind, file } = boot.workspace;
    if (kind === "file") return file;
    if (kind === "empty") return null;
    const requested = this.deps.location.fileParam();
    if (requested && files.includes(requested)) return requested;
    if (boot.doc && files.includes(boot.doc.path)) return boot.doc.path;
    return kind === "browser" ? (files[0] ?? null) : null;
  }

  async refreshFiles(): Promise<void> {
    if (!this.hasTabs.value) return;
    this.files.value = treeOrder(await this.deps.platform.listFiles());
  }

  find(path: string): OpenDoc | undefined {
    return this.tabs.value.find((doc) => doc.path.value === path);
  }

  /** Open `path` in a tab, or switch to its tab. */
  async open(path: string, known?: Doc): Promise<void> {
    const existing = this.find(path);
    if (existing) {
      await this.activate(existing);
      return;
    }
    if (this.tabs.value.length >= MAX_TABS) {
      this.status.error("Close a tab to open more files");
      return;
    }
    this.loading.value = true;
    try {
      const disk = known ?? (await this.deps.platform.readDoc(path));
      if (this.find(path)) return;
      const session = this.deps.editor.createSession(disk.text);
      const doc = new OpenDoc(
        session,
        disk.path,
        disk.text,
        disk.revision,
        (target) => this.write(target),
        this.deps.timing,
      );
      this.tabs.value = [...this.tabs.value, doc];
      await this.activate(doc);
      this.status.saved("Loaded");
    } catch (error) {
      this.status.error("Load failed");
      void this.deps.prompts.error("Could not open file", messageOf(error));
    } finally {
      this.loading.value = false;
    }
  }

  /** Show `doc`. Unsaved edits of the document left behind are written first. */
  async activate(doc: OpenDoc): Promise<void> {
    const previous = this.active.value;
    if (doc === previous) return;
    const request = ++this.activation;
    if (doc.externalPending && doc.dirty.value) {
      const resolved = await this.resolveConflict(doc);
      if (!resolved || request !== this.activation) return;
    }
    if (previous?.dirty.value) await previous.saver.flush();
    if (request !== this.activation || !this.tabs.value.includes(doc)) return;
    this.show(doc);
  }

  private show(doc: OpenDoc): void {
    // Active first: the editor resolves the document's images against it while rendering.
    this.active.value = doc;
    this.deps.editor.show(doc.session);
    this.syncLocation();
  }

  private showNothing(): void {
    this.deps.editor.show(null);
    this.active.value = null;
    this.syncLocation();
    const { kind } = this.info.value;
    if (kind === "empty") this.status.set("Open a file or folder");
    else this.status.set("Select a file");
  }

  /** Move to the next (1) or previous (-1) tab, wrapping around. */
  async cycle(direction: 1 | -1): Promise<void> {
    const tabs = this.tabs.value;
    const current = this.active.value;
    if (tabs.length < 2 || !current) return;
    const index = tabs.indexOf(current);
    const next = tabs[(index + direction + tabs.length) % tabs.length];
    if (next) await this.activate(next);
  }

  /** Close a tab, asking first when it has unsaved edits. Resolves false when cancelled. */
  async close(doc: OpenDoc): Promise<boolean> {
    if (doc.dirty.value) {
      const choice = await this.deps.prompts.closeDirty(doc);
      if (choice === "cancel") return false;
      if (choice === "save") {
        doc.recreateDeclined = false;
        if (!(await doc.saver.flush())) return false;
      }
    }
    this.discard(doc);
    return true;
  }

  /** Remove a tab without saving. */
  private discard(doc: OpenDoc): void {
    doc.saver.cancel();
    const tabs = this.tabs.value;
    const index = tabs.indexOf(doc);
    if (index < 0) return;
    const remaining = tabs.filter((tab) => tab !== doc);
    this.tabs.value = remaining;
    if (this.active.value !== doc) return;
    this.activation++;
    const next = remaining[index] ?? remaining[index - 1];
    if (next) this.show(next);
    else this.showNothing();
  }

  private edited(session: DocSession): void {
    if (this.applyingExternal) return;
    const doc = this.tabs.value.find((tab) => tab.session === session);
    if (!doc) return;
    this.edits++;
    doc.refreshDirty();
    if (!doc.dirty.value) return;
    doc.saver.edited();
    if (this.status.text !== "Unsaved changes") this.status.set("Unsaved changes");
  }

  private async write(doc: OpenDoc): Promise<void> {
    if (doc.askingAboutDisk) return;
    if (doc.deleted.value) {
      await this.recreate(doc);
      return;
    }
    const node = doc.snapshot();
    const text = await this.deps.editor.markdown(doc.session);
    this.status.saving();
    try {
      const revision = await this.deps.platform.writeDoc(doc.path.value, text, doc.revision);
      doc.markSynced(text, revision, node);
      this.showSynced(doc);
    } catch (error) {
      if (isPlatformError(error, "conflict")) {
        if (!doc.askingAboutDisk) await this.resolveConflict(doc);
      } else if (isPlatformError(error, "not-found")) {
        doc.deleted.value = true;
        await this.recreate(doc);
      } else this.status.error("Save failed");
    }
  }

  /** After a write. An edit made while it ran is still to be saved. */
  private showSynced(doc: OpenDoc): void {
    if (doc.dirty.value) this.status.set("Unsaved changes");
    else this.status.saved(this.savedText);
  }

  /** Disk changed under unsaved edits. Resolves false when the user cancelled. */
  private async resolveConflict(doc: OpenDoc): Promise<boolean> {
    const choice = await this.askAboutDisk(doc, () => this.deps.prompts.conflict(doc));
    if (choice === "cancel") {
      this.status.set("Unsaved changes");
      return false;
    }
    try {
      if (choice === "save") await this.overwrite(doc);
      else await this.reload(doc);
      return true;
    } catch {
      this.status.error(choice === "save" ? "Save failed" : "Load failed");
      return false;
    }
  }

  private async overwrite(doc: OpenDoc): Promise<void> {
    const node = doc.snapshot();
    const text = await this.deps.editor.markdown(doc.session);
    this.status.saving();
    const revision = await this.deps.platform.writeDoc(doc.path.value, text, null);
    doc.markSynced(text, revision, node);
    this.showSynced(doc);
  }

  private async recreate(doc: OpenDoc): Promise<void> {
    if (doc.recreateDeclined) return;
    if (!(await this.deps.prompts.recreateDeleted(doc))) {
      doc.recreateDeclined = true;
      this.status.set("Unsaved changes");
      return;
    }
    const node = doc.snapshot();
    const text = await this.deps.editor.markdown(doc.session);
    this.status.saving();
    try {
      const created = await this.deps.platform.createDoc(doc.path.value, text);
      doc.deleted.value = false;
      doc.markSynced(text, created.revision, node);
      this.showSynced(doc);
      await this.refreshFiles();
    } catch {
      this.status.error("Save failed");
    }
  }

  private async reload(doc: OpenDoc): Promise<void> {
    this.applyDisk(doc, await this.deps.platform.readDoc(doc.path.value));
    this.status.saved("Reloaded from disk");
  }

  private applyDisk(doc: OpenDoc, disk: Doc): void {
    this.applyingExternal = true;
    try {
      this.deps.editor.applyExternal(doc.session, disk.text);
    } finally {
      this.applyingExternal = false;
    }
    doc.deleted.value = false;
    doc.markSynced(disk.text, disk.revision);
  }

  /** Save every open document. Resolves true when nothing is left unsaved. */
  async flushAll(): Promise<boolean> {
    const results = await Promise.all(this.tabs.value.map((doc) => doc.saver.flush()));
    return results.every(Boolean);
  }

  hasUnsaved(): boolean {
    return this.tabs.value.some((doc) => doc.dirty.value || doc.saver.busy);
  }

  /** Save, or let the user give up unsaved edits. Resolves false when the user stays. */
  async leave(): Promise<boolean> {
    for (;;) {
      const edits = this.edits;
      if (await this.flushAll()) return true;
      // Edited while saving: save that too rather than call it a failure.
      if (this.edits === edits) return this.deps.prompts.leaveUnsaved();
    }
  }

  /** Resolves once no image is being stored, and each stored one is in its document. */
  async settled(): Promise<void> {
    do {
      await Promise.allSettled(this.uploads);
      // The editor inserts an image, and starts storing the next, after the stored one resolves.
      await new Promise((resolve) => setTimeout(resolve));
    } while (this.uploads.size > 0);
  }

  /**
   * Runs `task` with the workspace held as it is, after any switch under way. Meanwhile menu
   * commands are ignored, and a file or folder the OS asks to open waits: `reopen` names it,
   * and it opens once the task is over.
   */
  async hold<T>(task: () => Promise<T>): Promise<T> {
    const run = this.switching.then(async () => {
      this.held = true;
      try {
        return await task();
      } finally {
        this.held = false;
      }
    });
    this.switching = run.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await run;
    } finally {
      const opened = this.heldOpen;
      this.heldOpen = null;
      if (opened) void this.handleEvent({ type: "open-path", path: opened });
    }
  }

  /** What to open again after a restart: this folder's tabs, or what the OS asked for meanwhile. */
  reopen(): Reopen {
    return {
      open: this.heldOpen,
      tabs: this.hasTabs.value ? this.tabs.value.map((doc) => doc.path.value) : [],
      active: this.active.value?.path.value ?? null,
    };
  }

  /** Close this workspace and load the one `next` returns (null: stay). */
  switchTo(next: () => Promise<Boot | null>): Promise<void> {
    this.switching = this.switching.then(async () => {
      if (!(await this.leave())) return;
      try {
        const boot = await next();
        if (boot) await this.load(boot);
      } catch (error) {
        void this.deps.prompts.error("Could not open", messageOf(error));
      }
    });
    return this.switching;
  }

  async handleEvent(event: PlatformEvent): Promise<void> {
    switch (event.type) {
      case "doc-changed":
        await this.onDiskChange(event.path);
        break;
      case "doc-removed":
        this.onDiskRemove(event.path);
        await this.refreshFiles();
        break;
      case "doc-renamed":
        this.onDiskRename(event.from, event.to);
        await this.refreshFiles();
        break;
      case "files-changed":
        await this.refreshFiles();
        break;
      case "connection":
        this.status.offline.value = !event.online;
        break;
      case "save-now":
        await this.flushAll();
        break;
      case "close-requested":
        this.deps.platform.finishClose?.(await this.leave());
        break;
      case "open-path": {
        if (this.held) {
          this.heldOpen = event.path;
          break;
        }
        const { openPath } = this.deps.platform;
        if (openPath) await this.switchTo(() => openPath(event.path));
        break;
      }
      case "menu":
        if (!this.held) await this.onMenu(event.command);
        break;
    }
  }

  private async onMenu(command: "open" | "close-workspace" | "undo" | "redo"): Promise<void> {
    const { platform } = this.deps;
    if (command === "undo" || command === "redo") this.deps.editor.run(command);
    else if (command === "open") await this.pickAndOpen();
    else if (command === "close-workspace" && platform.closeWorkspace) {
      const closeWorkspace = platform.closeWorkspace;
      await this.switchTo(() => closeWorkspace());
    }
  }

  /** Native picker, then open what was picked. */
  async pickAndOpen(): Promise<void> {
    const { pickPath, openPath } = this.deps.platform;
    if (!pickPath || !openPath) return;
    const picked = await pickPath();
    if (picked) await this.switchTo(() => openPath(picked));
  }

  /** One question at a time per document: a save or another change must not ask again meanwhile. */
  private async askAboutDisk<T>(doc: OpenDoc, ask: () => Promise<T>): Promise<T> {
    doc.saver.cancel();
    doc.askingAboutDisk = true;
    try {
      return await ask();
    } finally {
      doc.askingAboutDisk = false;
    }
  }

  private async onDiskChange(path: string): Promise<void> {
    const doc = this.find(path);
    if (!doc || doc.askingAboutDisk) return;
    let disk: Doc;
    try {
      disk = await this.deps.platform.readDoc(path);
    } catch {
      return;
    }
    if (doc.askingAboutDisk || disk.revision === doc.revision) return;
    doc.deleted.value = false;
    if (disk.text === doc.savedText) {
      doc.revision = disk.revision;
      return;
    }
    if (!doc.dirty.value) {
      this.applyDisk(doc, disk);
      if (doc === this.active.value) this.status.saved("Reloaded from disk");
      return;
    }
    if (disk.text === (await this.deps.editor.markdown(doc.session))) {
      doc.markSynced(disk.text, disk.revision);
      return;
    }
    // A save that ran meanwhile may have met the same change.
    if (doc.askingAboutDisk) return;
    if (doc !== this.active.value) {
      doc.externalPending = true;
      return;
    }
    if (await this.askAboutDisk(doc, () => this.deps.prompts.reloadExternal(doc))) {
      this.applyDisk(doc, disk);
      this.status.saved("Reloaded from disk");
    } else {
      doc.revision = disk.revision;
      this.status.set("External change ignored");
      doc.saver.edited();
    }
  }

  private onDiskRemove(path: string): void {
    const doc = this.find(path);
    if (doc) doc.deleted.value = true;
  }

  /** The tab takes the new name, so later saves keep it. */
  private onDiskRename(from: string, to: string): void {
    const info = this.info.value;
    batch(() => {
      const doc = this.find(from);
      if (doc) doc.path.value = to;
      if (info.file === from) {
        const location = info.location && info.location.slice(0, -from.length) + to;
        this.info.value = { ...info, file: to, location };
      }
    });
    this.syncLocation();
  }

  async createFile(name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    const path = withMarkdownExtension(trimmed);
    if (hasNoStem(path)) {
      await this.deps.prompts.error(
        "Could not create file",
        "File name must not be empty or only dots.",
      );
      return;
    }
    try {
      await this.deps.platform.createDoc(path, "");
    } catch (error) {
      await this.deps.prompts.error("Could not create file", messageOf(error));
      return;
    }
    await this.refreshFiles();
    await this.open(path);
  }

  /** Rename a file or folder. Resolves to its path afterwards, the same one when it failed. */
  async rename(path: string, newName: string, isFile: boolean): Promise<string> {
    const name = newName.trim();
    const invalid = renameError(name, isFile);
    if (invalid) {
      await this.deps.prompts.error("Could not rename", invalid);
      return path;
    }
    const target = joinPath(dirname(path), name);
    if (target === path) return path;
    const moved = this.tabs.value.filter((doc) => isWithin(doc.path.value, path));
    await Promise.all(moved.map((doc) => doc.saver.flush()));
    try {
      await this.deps.platform.rename(path, target);
    } catch (error) {
      await this.deps.prompts.error("Could not rename", messageOf(error));
      return path;
    }
    batch(() => {
      for (const doc of moved) doc.path.value = movedPath(doc.path.value, path, target);
    });
    this.syncLocation();
    await this.refreshFiles();
    return target;
  }

  /** Delete a file and close its tab without asking about unsaved edits. */
  async remove(path: string): Promise<void> {
    const doc = this.find(path);
    doc?.saver.cancel();
    try {
      await this.deps.platform.deleteDoc(path);
    } catch (error) {
      await this.deps.prompts.error("Could not delete file", messageOf(error));
      return;
    }
    if (doc) this.discard(doc);
    await this.refreshFiles();
  }

  /** Copy dropped or picked markdown files into the workspace root and open the first. */
  async importFiles(files: readonly File[]): Promise<void> {
    const markdown = files.filter((file) => isMarkdownPath(file.name));
    const [dropped] = markdown;
    if (dropped && this.info.value.kind === "file") return this.replaceOpenWith(dropped);
    if (markdown.length === 0 || !this.hasTabs.value) return;
    this.status.saving("Importing markdown...");
    const imported: string[] = [];
    try {
      for (const file of markdown) {
        const path = basename(file.name);
        if (await this.importOne(path, await file.text())) imported.push(path);
      }
    } catch (error) {
      this.status.error("Markdown import failed");
      void this.deps.prompts.error("Could not import", messageOf(error));
      await this.refreshFiles();
      return;
    }
    await this.refreshFiles();
    const [first] = imported;
    if (first) await this.open(first);
    // Opening says "Loaded"; the import is the news. A failed open keeps its own status.
    if (!first || this.find(first)) this.status.saved("Markdown imported");
  }

  private async replaceOpenWith(file: File): Promise<void> {
    const doc = this.active.value;
    if (!doc || !(await this.deps.prompts.replaceOpen(doc.path.value, file.name))) return;
    try {
      const text = await file.text();
      const revision = await this.deps.platform.writeDoc(doc.path.value, text, null);
      this.applyDisk(doc, { path: doc.path.value, text, revision });
    } catch (error) {
      this.status.error("Markdown import failed");
      void this.deps.prompts.error("Could not import", messageOf(error));
      return;
    }
    this.status.saved("Markdown imported");
  }

  private async importOne(path: string, text: string): Promise<boolean> {
    const { platform } = this.deps;
    try {
      await platform.createDoc(path, text);
      return true;
    } catch (error) {
      if (!isPlatformError(error, "exists")) throw error;
    }
    if (!(await this.deps.prompts.replaceExisting(path))) return false;
    const revision = await platform.writeDoc(path, text, null);
    const open = this.find(path);
    if (open) this.applyDisk(open, { path, text, revision });
    return true;
  }

  /** EditorHost.saveImage for the active document. */
  saveImage(file: File): Promise<string> {
    const upload = this.storeImage(file);
    this.uploads.add(upload);
    const done = () => this.uploads.delete(upload);
    upload.then(done, done);
    return upload;
  }

  private async storeImage(file: File): Promise<string> {
    const doc = this.active.value;
    if (!doc) throw new Error("No document is open.");
    this.status.saving("Uploading image...");
    try {
      const name = file.name || pastedImageName(file.type, ++this.imageCounter);
      const src = await this.deps.platform.saveImage(doc.path.value, name, file);
      this.status.saved("Image uploaded");
      return src;
    } catch (error) {
      this.status.error("Image upload failed");
      throw error;
    }
  }

  imageUrl(src: string): string {
    const doc = this.active.value;
    return doc ? this.deps.platform.imageUrl(doc.path.value, src) : src;
  }

  /** Title and `?file=` for the active document. */
  syncLocation(): void {
    const { location } = this.deps;
    const path = this.active.value?.path.value ?? null;
    const kind = this.info.value.kind;
    if (!path) location.setTitle(APP_TITLE);
    else location.setTitle(kind === "file" ? basename(path) : path);
    if (this.hasTabs.value) location.setFileParam(path);
  }
}
