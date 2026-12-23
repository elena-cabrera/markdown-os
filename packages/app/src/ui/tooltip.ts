import { parseTooltip } from "../lib/shortcuts.ts";
import type { Os } from "../platform/types.ts";

const SHOW_DELAY_MS = 400;
const GAP = 8;
const EDGE = 8;

/**
 * Tooltips for every element with `data-tooltip`, shown after 400 ms of hover (not touch) or
 * keyboard focus. "Label (Mod+K)" renders as a label plus key chips for the platform.
 */
export function installTooltips(os: () => Os, signal: AbortSignal): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let target: HTMLElement | null = null;
  let tip: HTMLElement | null = null;

  const hide = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    target = null;
    tip?.remove();
    tip = null;
  };

  const show = (element: HTMLElement) => {
    const text = element.dataset.tooltip;
    if (!text || !element.isConnected) return;
    const { label, keys } = parseTooltip(text, os());
    tip = document.createElement("div");
    tip.className = "tooltip";
    tip.setAttribute("role", "tooltip");
    const labelEl = document.createElement("span");
    labelEl.className = "tooltip-label";
    labelEl.textContent = label;
    tip.append(labelEl);
    if (keys.length) {
      const keysEl = document.createElement("span");
      keysEl.className = "tooltip-keys";
      for (const key of keys) {
        const kbd = document.createElement("kbd");
        kbd.textContent = key;
        keysEl.append(kbd);
      }
      tip.append(keysEl);
    }
    document.body.append(tip);
    const anchor = element.getBoundingClientRect();
    const box = tip.getBoundingClientRect();
    let top = anchor.top - box.height - GAP;
    if (top < EDGE) top = anchor.bottom + GAP;
    const left = Math.min(
      Math.max(anchor.left + anchor.width / 2 - box.width / 2, EDGE),
      window.innerWidth - box.width - EDGE,
    );
    tip.style.top = `${top}px`;
    tip.style.left = `${left}px`;
  };

  const schedule = (element: HTMLElement) => {
    if (element === target) return;
    hide();
    target = element;
    timer = setTimeout(() => show(element), SHOW_DELAY_MS);
  };

  const owner = (node: EventTarget | null) =>
    node instanceof Element ? node.closest<HTMLElement>("[data-tooltip]") : null;

  document.addEventListener(
    "pointerover",
    (event) => {
      if (event.pointerType === "touch") return;
      const element = owner(event.target);
      if (element) schedule(element);
      else hide();
    },
    { signal },
  );
  document.addEventListener(
    "pointerout",
    (event) => {
      if (target && !target.contains(event.relatedTarget as Node | null)) hide();
    },
    { signal },
  );
  document.addEventListener(
    "focusin",
    (event) => {
      const element = owner(event.target);
      if (element?.matches(":focus-visible")) schedule(element);
    },
    { signal },
  );
  document.addEventListener("focusout", hide, { signal });
  document.addEventListener("pointerdown", hide, { capture: true, signal });
  document.addEventListener("scroll", hide, { capture: true, signal });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") hide();
    },
    { signal },
  );
}
