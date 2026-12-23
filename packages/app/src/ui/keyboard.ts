import { hasModifier } from "../lib/shortcuts.ts";
import type { App } from "./app-context.ts";
import { toggleFocusMode } from "./focus-mode.ts";

export function openFind(app: App): void {
  app.layout.findOpen.value = true;
  app.layout.findRequest.value++;
}

/**
 * App-wide shortcuts. Editing shortcuts belong to the editor. Mod+S saves now instead of the
 * browser's "Save page as"; tab shortcuts work where the browser lets the page see them.
 */
export function installShortcuts(app: App, signal: AbortSignal): void {
  const { workspace, layout } = app;
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || app.dialogs.current.value) return;
      const os = workspace.os.value;
      const mod = hasModifier(event, os);
      const key = event.key.toLowerCase();

      if (mod && !event.shiftKey && !event.altKey && key === "s") {
        event.preventDefault();
        void workspace.flushAll();
      } else if (mod && !event.shiftKey && !event.altKey && key === "f") {
        event.preventDefault();
        openFind(app);
      } else if (
        (event.ctrlKey && event.shiftKey && !event.altKey && key === "f") ||
        event.key === "F11"
      ) {
        event.preventDefault();
        toggleFocusMode(layout);
      } else if (mod && !event.shiftKey && key === "w" && workspace.hasTabs.value) {
        const doc = workspace.active.value;
        if (!doc) return;
        event.preventDefault();
        void workspace.close(doc);
      } else if (
        event.ctrlKey &&
        !event.metaKey &&
        event.key === "Tab" &&
        workspace.hasTabs.value
      ) {
        event.preventDefault();
        void workspace.cycle(event.shiftKey ? -1 : 1);
      }
    },
    { signal },
  );
}
