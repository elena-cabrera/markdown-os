import { type IconName, icons } from "./icons.ts";
import { tooltip } from "./shortcuts.ts";

type Attrs = Record<string, string | number | boolean | null | undefined>;

/** Create an element with attributes and children. `null`/`false` attributes are skipped. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    el.setAttribute(name, value === true ? "" : String(value));
  }
  el.append(...children);
  return el;
}

export interface IconButtonOptions {
  icon: IconName;
  label: string;
  /** ProseMirror-style key name, shown in the tooltip, e.g. "Mod-b". */
  keys?: string;
  className?: string;
  onClick: (event: MouseEvent) => void;
}

/**
 * An icon button that never takes the editor selection: mousedown is cancelled so the caret
 * stays where it was, and the action runs on click.
 */
export function iconButton({ icon, label, keys, className, onClick }: IconButtonOptions) {
  const button = h("button", {
    type: "button",
    class: className ? `md-icon-button ${className}` : "md-icon-button",
    "aria-label": label,
    "data-tooltip": tooltip(label, keys),
    tabindex: -1,
  });
  button.innerHTML = icons[icon];
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick(event);
  });
  return button;
}

export function setButtonLabel(button: HTMLElement, label: string, keys?: string) {
  button.setAttribute("aria-label", label);
  button.setAttribute("data-tooltip", tooltip(label, keys));
}

export function setIcon(button: HTMLElement, icon: IconName) {
  button.innerHTML = icons[icon];
}

/** Copy text, falling back to a hidden textarea where the async clipboard is unavailable. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = h("textarea", { style: "position:fixed;opacity:0" });
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}

/** Show a check icon and "Copied" for 1.5 s on a copy button. */
export function flashCopied(button: HTMLElement, label: string) {
  setIcon(button, "check");
  setButtonLabel(button, "Copied");
  button.classList.add("is-copied");
  setTimeout(() => {
    setIcon(button, "copy");
    setButtonLabel(button, label);
    button.classList.remove("is-copied");
  }, 1500);
}
