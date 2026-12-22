import type { App } from "./app-context.ts";
import { lazyComponent } from "./lazy.tsx";

// Parts of the window that are not needed to show and edit a document. Each loads on first
// use, and `prefetchLazyParts` loads them all once the first document is on screen.

export const FindBar = lazyComponent(() => import("./FindBar.tsx").then((m) => m.FindBar));
export const DialogView = lazyComponent(() =>
  import("../dialogs/Dialog.tsx").then((m) => m.DialogView),
);
export const OptionsMenuItems = lazyComponent(() =>
  import("./OptionsMenuItems.tsx").then((m) => m.OptionsMenuItems),
);
export const UpdateBanner = lazyComponent(() =>
  import("./UpdateBanner.tsx").then((m) => m.UpdateBanner),
);
export const Picker = lazyComponent(() => import("./Picker.tsx").then((m) => m.Picker));

/** Load every lazy part when the browser is idle, so their first use is instant. */
export function prefetchLazyParts(app: App): void {
  const run = () => {
    for (const part of [FindBar, DialogView, OptionsMenuItems]) void part.load();
    void app.editor.preload();
  };
  if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 200);
}
