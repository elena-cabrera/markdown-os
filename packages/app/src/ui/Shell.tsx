import { useSignalEffect } from "@preact/signals";
import { DialogHost } from "../dialogs/Dialog.tsx";
import { useApp } from "./app-context.ts";
import { DropFileIcon } from "./icons.tsx";
import { Picker } from "./Picker.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { TabsBar } from "./TabsBar.tsx";
import { TopBar } from "./TopBar.tsx";
import { ViewArea } from "./ViewArea.tsx";

/** The whole window. Layout states are classes on <html>, which index.html also sets at boot. */
export function Shell() {
  const { workspace, layout, dialogs } = useApp();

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
          {workspace.hasTabs.value && workspace.tabs.value.length > 0 && <TabsBar />}
          <ViewArea />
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
      <Picker />
      <DialogHost dialogs={dialogs} />
    </>
  );
}
