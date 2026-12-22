import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { useApp } from "./app-context.ts";
import { toggleFocusMode } from "./focus-mode.ts";
import { Chevron, FocusIcon, PdfIcon } from "./icons.tsx";
import { exportPdf } from "./pdf-export.ts";
import { ThemeMenu } from "./ThemeMenu.tsx";

/** "Options": Export to PDF, Theme, Focus mode. */
export function OptionsMenu() {
  const app = useApp();
  const open = useSignal(false);
  const anchor = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open.value) return;
    const outside = (event: Event) => {
      if (!anchor.current?.contains(event.target as Node)) open.value = false;
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open.value]);

  const close = (refocus: boolean) => {
    open.value = false;
    if (refocus) toggle.current?.focus();
  };

  const onMenuKey = (event: KeyboardEvent) => {
    const items = [
      ...(anchor.current?.querySelectorAll<HTMLElement>(
        ".menu > [role=menuitem], .menu > div > [role=menuitem]",
      ) ?? []),
    ];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (index < 0 && !items.length) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (event.key === "Tab") {
      close(false);
    }
  };

  return (
    <div class="menu-anchor" ref={anchor}>
      <button
        ref={toggle}
        type="button"
        class="text-btn"
        data-tooltip="Actions"
        aria-label="Open options menu"
        aria-haspopup="menu"
        aria-expanded={open.value}
        onClick={() => {
          open.value = !open.value;
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open.value) {
            event.preventDefault();
            open.value = true;
            requestAnimationFrame(() =>
              anchor.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus(),
            );
          }
        }}
      >
        <span class="label">Options</span>
        <Chevron />
      </button>
      {open.value && (
        <div class="menu" role="menu" aria-label="Options" onKeyDown={onMenuKey}>
          <button
            type="button"
            role="menuitem"
            class="menu-item"
            disabled={!app.workspace.active.value}
            onClick={() => {
              close(false);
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
              close(false);
              toggleFocusMode(app.layout);
            }}
          >
            <FocusIcon />
            <span>Focus mode</span>
          </button>
        </div>
      )}
    </div>
  );
}
