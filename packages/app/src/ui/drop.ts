import { isMarkdownPath } from "../lib/paths.ts";
import type { App } from "./app-context.ts";

function hasFiles(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types.includes("Files"));
}

/**
 * Files dragged over the window show the "Drop File" overlay. Dropped markdown files are
 * imported into the workspace; images dropped on the document are left to the editor; any
 * other drop is swallowed so the window never navigates to the file.
 */
export function installDropImport(app: App, signal: AbortSignal): void {
  const { dragging } = app.layout;
  let depth = 0;
  const reset = () => {
    depth = 0;
    dragging.value = false;
  };

  window.addEventListener(
    "dragenter",
    (event) => {
      if (!hasFiles(event)) return;
      depth++;
      dragging.value = true;
    },
    { signal },
  );
  window.addEventListener(
    "dragleave",
    (event) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) dragging.value = false;
    },
    { signal },
  );
  window.addEventListener(
    "dragover",
    (event) => {
      if (hasFiles(event)) event.preventDefault();
    },
    { signal },
  );
  window.addEventListener(
    "drop",
    (event) => {
      reset();
      const files = [...(event.dataTransfer?.files ?? [])];
      const markdown = files.find((file) => isMarkdownPath(file.name));
      if (!markdown) return;
      event.preventDefault();
      event.stopPropagation();
      // Without a folder to import into, the desktop opens the dropped file instead.
      if (!app.workspace.hasTabs.value && app.platform.openDropped) {
        app.platform.openDropped(markdown);
      } else {
        void app.workspace.importFiles(files);
      }
    },
    { capture: true, signal },
  );
  window.addEventListener(
    "drop",
    (event) => {
      if (hasFiles(event)) event.preventDefault();
    },
    { signal },
  );
}
