import { useSignalEffect } from "@preact/signals";
import { useApp } from "./app-context.ts";
import { DropFileIcon } from "./icons.tsx";
import { DialogView, Picker } from "./lazy-parts.ts";
import { Sidebar } from "./Sidebar.tsx";
import { TabsBar } from "./TabsBar.tsx";
import { TopBar } from "./TopBar.tsx";
import { ViewArea } from "./ViewArea.tsx";

/** The whole window. Layout states are classes on <html>, which index.html also sets at boot. */
export function Shell() {
  const { workspace, layout, dialogs, platform } = useApp();
  const dialog = dialogs.current.value;
  const picking =
    workspace.ready.value && workspace.info.value.kind === "empty" && Boolean(platform.pickPath);

  useSignalEffect(() => {
    const root = document.documentElement.classList;
    root.toggle("sidebar-collapsed", layout.sidebarCollapsed.value);
    root.toggle("drawer-open", layout.drawerOpen.value);
    root.toggle("focus-mode", layout.focusMode.value);
    root.toggle("drop-active", layout.dragging.value);
  });

  return (
    <>
      <div class="container chrome">
        <Sidebar />
        {layout.drawerOpen.value && (
          <div
            class="drawer-scrim"
            aria-hidden="true"
            onClick={() => {
              layout.drawerOpen.value = false;
            }}
          />
        )}
        <main class="main panel">
          <TopBar />
          {workspace.hasTabs.value && <TabsBar />}
          <ViewArea />
          {!workspace.ready.value && (
            <p class="boot-message boot-overlay">Loading markdown document...</p>
          )}
        </main>
      </div>
      {layout.dragging.value && (
        <div class="drop-overlay" aria-hidden="true">
          <div class="drop-card">
            <DropFileIcon />
            <span>Drop File</span>
          </div>
        </div>
      )}
      {picking && <Picker />}
      {dialog && (
        <DialogView key={dialog.id} dialog={dialog} onAnswer={(answer) => dialogs.answer(answer)} />
      )}
    </>
  );
}
