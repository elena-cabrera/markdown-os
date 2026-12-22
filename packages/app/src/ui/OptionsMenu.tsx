import { useSignal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Chevron } from "./icons.tsx";
import { OptionsMenuItems } from "./lazy-parts.ts";

/** "Options": Export to PDF, Theme, Focus mode. */
export function OptionsMenu() {
  const open = useSignal(false);
  const anchor = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  // A layout effect, so Esc pressed right after the click already finds the listener.
  useLayoutEffect(() => {
    if (!open.value) return;
    const outside = (event: Event) => {
      if (!anchor.current?.contains(event.target as Node)) open.value = false;
    };
    // Esc from anywhere; inside the menu its own handlers (theme list first) take it.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        open.value = false;
        if (anchor.current?.contains(document.activeElement)) toggle.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", onEscape);
    };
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
          <OptionsMenuItems close={() => close(false)} />
        </div>
      )}
    </div>
  );
}
