import { useApp } from "./app-context.ts";
import { toggleFocusMode } from "./focus-mode.ts";
import { FocusIcon, PdfIcon } from "./icons.tsx";
import { exportPdf } from "./pdf-export.ts";
import { ThemeMenu } from "./ThemeMenu.tsx";

/** The items of the open "Options" menu. `close` closes the menu. */
export function OptionsMenuItems({ close }: { close: () => void }) {
  const app = useApp();
  return (
    <>
      <button
        type="button"
        role="menuitem"
        class="menu-item"
        disabled={!app.workspace.active.value}
        onClick={() => {
          close();
          void exportPdf(app);
        }}
      >
        <PdfIcon />
        <span>Export to PDF</span>
      </button>
      <ThemeMenu />
      <button
        type="button"
        role="menuitem"
        class="menu-item"
        onClick={() => {
          close();
          toggleFocusMode(app.layout);
        }}
      >
        <FocusIcon />
        <span>Focus mode</span>
      </button>
    </>
  );
}
