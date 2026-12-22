import type { App } from "./app-context.ts";

/**
 * Pending edits are written when the window loses focus, or the page is hidden or closed: after
 * those the process may end without warning (a Windows logoff, a killed browser tab). If some are
 * still unsaved when the window closes, the browser asks the user to confirm. The desktop shell
 * asks in its own way (`close-requested`), and a browser prompt there would hold up its quit.
 */
export function installLifecycle(
  { platform, workspace }: Pick<App, "platform" | "workspace">,
  signal: AbortSignal,
): void {
  const flush = () => void workspace.flushAll();
  window.addEventListener("pagehide", flush, { signal });
  window.addEventListener("blur", flush, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") flush();
    },
    { signal },
  );
  if (platform.kind === "desktop") return;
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
