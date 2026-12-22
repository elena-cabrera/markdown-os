import type { ThemeId } from "@markdown-os/editor";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { THEMES, themeInfo } from "../state/theme.ts";
import { useApp } from "./app-context.ts";
import { CheckIcon, Chevron } from "./icons.tsx";

/** Four dots painted with the tokens of `theme` (see .swatch in topbar.css), so they cannot drift. */
function Swatch({ theme }: { theme: ThemeId }) {
  return (
    <span class="swatch" aria-hidden="true">
      <span data-theme={theme} />
      <span data-theme={theme} />
      <span data-theme={theme} />
      <span data-theme={theme} />
    </span>
  );
}

/** Theme submenu of Options: a listbox that opens to the left. */
export function ThemeMenu() {
  const { theme } = useApp();
  const open = useSignal(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const current = themeInfo(theme.current.value);
  /** Option focused when the list opens: "first", "last" or the current theme. */
  const openAt = useRef<"first" | "last" | "current">("current");

  useEffect(() => {
    if (!open.value) return;
    const options = [...(list.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
    const target =
      openAt.current === "first"
        ? options[0]
        : openAt.current === "last"
          ? options.at(-1)
          : list.current?.querySelector<HTMLElement>("[aria-selected=true]");
    target?.focus();
  }, [open.value]);

  const show = (at: "first" | "last" | "current") => {
    openAt.current = at;
    open.value = true;
  };
  const hide = (refocus: boolean) => {
    open.value = false;
    if (refocus) toggle.current?.focus();
  };
  const choose = (id: ThemeId) => {
    theme.choose(id);
    hide(true);
  };

  const onToggleKey = (event: KeyboardEvent) => {
    const opens: Record<string, "first" | "last" | "current"> = {
      ArrowDown: "first",
      ArrowUp: "last",
      ArrowLeft: "current",
      Enter: "current",
      " ": "current",
    };
    const at = opens[event.key];
    if (at && !open.value) {
      event.preventDefault();
      event.stopPropagation();
      show(at);
    }
  };

  const onListKey = (event: KeyboardEvent) => {
    const options = [...(list.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
    const index = options.indexOf(document.activeElement as HTMLElement);
    const focus = (i: number) => options[(i + options.length) % options.length]?.focus();
    event.stopPropagation();
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focus(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focus(index - 1);
        break;
      case "Home":
        event.preventDefault();
        focus(0);
        break;
      case "End":
        event.preventDefault();
        focus(options.length - 1);
        break;
      case "Enter":
      case " ": {
        event.preventDefault();
        const id = (document.activeElement as HTMLElement | null)?.dataset.themeId;
        if (id) choose(id as ThemeId);
        break;
      }
      case "Escape":
        event.preventDefault();
        hide(true);
        break;
      case "Tab":
        hide(false);
        break;
    }
  };

  return (
    <div class="menu-anchor">
      <button
        ref={toggle}
        type="button"
        role="menuitem"
        class="menu-item theme-item"
        aria-haspopup="listbox"
        aria-expanded={open.value}
        aria-label={`Select theme (current: ${current.name})`}
        data-tooltip={`Theme: ${current.name}`}
        onClick={() => (open.value ? hide(false) : show("current"))}
        onKeyDown={onToggleKey}
      >
        <Swatch theme={current.id} />
        <span>{current.name}</span>
        <Chevron />
      </button>
      {open.value && (
        <div
          ref={list}
          class="theme-list"
          role="listbox"
          aria-label="Theme selection"
          onKeyDown={onListKey}
        >
          {THEMES.map((option) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the listbox handles keyboard selection
            <div
              key={option.id}
              id={`theme-option-${option.id}`}
              role="option"
              class="theme-option"
              tabIndex={-1}
              data-theme-id={option.id}
              aria-selected={option.id === current.id}
              onClick={() => choose(option.id)}
            >
              <Swatch theme={option.id} />
              <span>{option.name}</span>
              <CheckIcon />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
