import { type Signal, signal } from "@preact/signals";
import { PREF_KEYS, readFlag, writeFlag } from "../lib/prefs.ts";

function persisted(key: string): Signal<boolean> {
  const flag = signal(readFlag(key));
  flag.subscribe((value) => writeFlag(key, value));
  return flag;
}

/** What is shown around the document. */
export class LayoutStore {
  readonly sidebarCollapsed = persisted(PREF_KEYS.sidebarCollapsed);
  readonly filesCollapsed = persisted(PREF_KEYS.fileTreeCollapsed);
  readonly tocCollapsed = persisted(PREF_KEYS.tocCollapsed);
  /** Phones: the sidebar drawer is open. */
  readonly drawerOpen = signal(false);
  readonly focusMode = signal(false);
  readonly findOpen = signal(false);
  /** Increments each time Find is asked to open, so an open bar refocuses its input. */
  readonly findRequest = signal(0);
  /** Files are being dragged over the window. */
  readonly dragging = signal(false);
  /** A PDF export is in progress. */
  readonly exporting = signal(false);
}
