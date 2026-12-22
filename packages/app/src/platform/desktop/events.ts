/**
 * Events from the shell, over one channel opened on the first `subscribe`. The shell keeps what
 * it sent before that and delivers it then.
 */
import { Channel } from "@tauri-apps/api/core";
import type { Os, PlatformEvent } from "../types.ts";
import { call } from "./ipc.ts";

type Listener = (event: PlatformEvent) => void;

export function shellEvents(os: Os) {
  const listeners = new Set<Listener>();
  let channel: Channel<PlatformEvent> | null = null;

  const emit = (event: PlatformEvent) => {
    if (event.type === "menu" && runInTextField(event.command)) return;
    // Tells the shell the page is alive, so it waits for `finish_close` instead of quitting.
    if (event.type === "close-requested") void call("defer_close").catch(() => {});
    for (const listener of listeners) listener(event);
  };
  const open = () => {
    channel = new Channel<PlatformEvent>(emit);
    void call("subscribe", { channel }).catch(() => {
      channel = null;
    });
  };
  // Windows has no menu bar, so the page handles the File menu's shortcut itself.
  if (os === "windows") {
    window.addEventListener("keydown", (event) => {
      if (isOpenShortcut(event)) {
        event.preventDefault();
        emit({ type: "menu", command: "open" });
      }
    });
  }

  return {
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      if (!channel) open();
      return () => listeners.delete(listener);
    },
  };
}

export function isOpenShortcut(event: KeyboardEvent): boolean {
  return (
    event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    event.key.toLowerCase() === "o"
  );
}

/** Edit › Undo while typing in a text field (find, rename) undoes there, not in the document. */
function runInTextField(command: string): boolean {
  if (command !== "undo" && command !== "redo") return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return false;
  document.execCommand(command);
  return true;
}
