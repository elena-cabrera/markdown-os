import type { DocSession } from "@markdown-os/editor";
import { signal } from "@preact/signals";
import { Saver, type SaverTiming } from "./saver.ts";

/**
 * One document open in a tab. Dirty means "edited since the last sync with disk" and is
 * decided by identity: the session's document node is compared with the one that was last
 * written or read. Nothing is serialized to find out.
 */
export class OpenDoc {
  readonly path;
  readonly dirty = signal(false);
  /** The file was removed on disk while open. */
  readonly deleted = signal(false);
  /** Disk revision the content was last read or written at. */
  revision: string;
  /** Text last read from or written to disk. */
  savedText: string;
  /** A newer version arrived on disk while this background tab had unsaved edits. */
  externalPending = false;
  /** The user is being asked what to do about a change on disk; saving waits for the answer. */
  askingAboutDisk = false;
  /** The user chose not to recreate the deleted file; autosave stays off until asked again. */
  recreateDeclined = false;
  readonly saver: Saver;
  private savedNode: unknown;

  constructor(
    readonly session: DocSession,
    path: string,
    text: string,
    revision: string,
    write: (doc: OpenDoc) => Promise<void>,
    timing?: SaverTiming,
  ) {
    this.path = signal(path);
    this.savedText = text;
    this.revision = revision;
    this.savedNode = session.state.doc;
    this.saver = new Saver({ isDirty: () => this.dirty.value, write: () => write(this) }, timing);
  }

  /** The document node of the session right now, to pass to `markSynced` after a write. */
  snapshot(): unknown {
    return this.session.state.doc;
  }

  /** Disk now holds `text` at `revision`, which is the content of `node`. */
  markSynced(text: string, revision: string, node: unknown = this.session.state.doc): void {
    this.savedText = text;
    this.revision = revision;
    this.savedNode = node;
    this.externalPending = false;
    this.refreshDirty();
  }

  refreshDirty(): void {
    this.dirty.value = this.session.state.doc !== this.savedNode;
  }
}
