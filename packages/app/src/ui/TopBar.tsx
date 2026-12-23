import { basename } from "../lib/paths.ts";
import { downloadActive } from "./actions.ts";
import { useApp } from "./app-context.ts";
import { DownloadIcon, RedoIcon, SidebarIcon, UndoIcon } from "./icons.tsx";
import { OptionsMenu } from "./OptionsMenu.tsx";

const PHONE_QUERY = "(max-width: 600px)";

export function TopBar() {
  const app = useApp();
  const { workspace, layout, status, editor, platform } = app;
  const doc = workspace.active.value;
  const kind = workspace.info.value.kind;
  const path = doc ? (kind === "file" ? basename(doc.path.value) : doc.path.value) : null;
  const shown = status.shown.value;
  const collapsed = layout.sidebarCollapsed.value;
  const sidebarLabel = collapsed ? "Show sidebar" : "Hide sidebar";

  const toggleSidebar = () => {
    if (matchMedia(PHONE_QUERY).matches) layout.drawerOpen.value = !layout.drawerOpen.value;
    else layout.sidebarCollapsed.value = !collapsed;
  };
  const history = (command: "undo" | "redo") => () => editor.run(command);

  return (
    <header class="top-bar">
      <div class="top-bar-left">
        <button
          type="button"
          class="bar-btn"
          data-tooltip={sidebarLabel}
          aria-label={sidebarLabel}
          aria-controls="sidebar"
          aria-expanded={!collapsed}
          onClick={toggleSidebar}
        >
          <SidebarIcon collapsed={collapsed} />
        </button>
        <div class="history-group">
          <button
            type="button"
            class="bar-btn"
            data-tooltip="Undo (Mod+Z)"
            aria-label="Undo"
            disabled={!doc}
            onMouseDown={(event) => event.preventDefault()}
            onClick={history("undo")}
          >
            <UndoIcon />
          </button>
          <button
            type="button"
            class="bar-btn"
            data-tooltip="Redo (Mod+Shift+Z)"
            aria-label="Redo"
            disabled={!doc}
            onMouseDown={(event) => event.preventDefault()}
            onClick={history("redo")}
          >
            <RedoIcon />
          </button>
        </div>
        <span class="save-status" role="status" aria-live="polite" data-tone={shown.tone}>
          {shown.text}
        </span>
      </div>
      <div class="current-path">{path && <span>{path}</span>}</div>
      <div class="top-bar-right">
        {platform.kind === "web" && (
          <button
            type="button"
            class="text-btn"
            data-tooltip="Download markdown"
            aria-label="Download markdown file"
            disabled={!doc}
            onClick={() => void downloadActive(app)}
          >
            <DownloadIcon />
            <span class="label">Download</span>
          </button>
        )}
        <OptionsMenu />
      </div>
    </header>
  );
}
