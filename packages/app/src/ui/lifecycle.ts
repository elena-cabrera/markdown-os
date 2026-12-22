import type { Workspace } from "../state/workspace.ts";

/**
 * Pending edits are written when the page is hidden or closed. If some are still unsaved when
 * the window closes, the browser asks the user to confirm.
 */
export function installLifecycle(workspace: Workspace, signal: AbortSignal): void {
  const flush = () => void workspace.flushAll();
  window.addEventListener("pagehide", flush, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") flush();
    },
    { signal },
  );
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (!workspace.hasUnsaved()) return;
      flush();
      event.preventDefault();
    },
    { signal },
  );
}
