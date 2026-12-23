import type { LayoutStore } from "../state/layout.ts";

/** Focus mode goes fullscreen; when the browser refuses, the app fills the window instead. */
export function toggleFocusMode(layout: LayoutStore): void {
  if (layout.focusMode.value) exitFocusMode(layout);
  else enterFocusMode(layout);
}

function enterFocusMode(layout: LayoutStore): void {
  layout.focusMode.value = true;
  const root = document.documentElement;
  const fallback = () => root.classList.add("focus-fallback");
  if (root.requestFullscreen) root.requestFullscreen().catch(fallback);
  else fallback();
}

export function exitFocusMode(layout: LayoutStore): void {
  layout.focusMode.value = false;
  document.documentElement.classList.remove("focus-fallback");
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
}

/** Leaving fullscreen by any means (Esc, the OS) leaves focus mode too. */
export function followFullscreen(layout: LayoutStore, signal: AbortSignal): void {
  document.addEventListener(
    "fullscreenchange",
    () => {
      const fallback = document.documentElement.classList.contains("focus-fallback");
      if (layout.focusMode.value && !document.fullscreenElement && !fallback) exitFocusMode(layout);
    },
    { signal },
  );
}
