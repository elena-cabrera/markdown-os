import { Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { h } from "../ui/dom.ts";
import { icons } from "../ui/icons.ts";
import { insertParagraphAt } from "./node-actions.ts";

/** Blocks (code, diagrams, display math) that show "+" handles, with their positions. */
const hosts = new WeakMap<Element, () => number | undefined>();

export function registerGapHost(dom: HTMLElement, getPos: () => number | undefined) {
  hosts.set(dom, getPos);
}

type Side = "before" | "after";

/** How close to the top or bottom edge of a block the pointer shows its handle. */
const edge = 40;

/**
 * "+" handles above and below code, diagram and math blocks. The handle is drawn over the gap
 * next to the block, in `layer`, outside the document: showing it never moves the block, so the
 * block's own buttons stay under the pointer.
 */
export function gapHandlesPlugin(layer: HTMLElement) {
  return new Plugin({ view: (view) => new GapHandles(view, layer) });
}

class GapHandles {
  private readonly button: HTMLButtonElement;
  private host: Element | null = null;
  private side: Side = "before";
  private frame = 0;
  private lastTarget: Element | null = null;
  private lastY = 0;

  constructor(
    private readonly view: EditorView,
    private readonly layer: HTMLElement,
  ) {
    const plus = h("span", { class: "md-gap-plus" });
    plus.innerHTML = icons.plus;
    this.button = h("button", { type: "button", tabindex: -1 }, plus) as HTMLButtonElement;
    this.button.addEventListener("mousedown", (event) => event.preventDefault());
    this.button.addEventListener("click", () => this.insert());
    this.button.addEventListener("pointerleave", this.onLeave);
    view.dom.addEventListener("pointermove", this.onMove);
    view.dom.addEventListener("pointerleave", this.onLeave);
  }

  private readonly onMove = (event: PointerEvent) => {
    this.lastTarget = event.target as Element;
    this.lastY = event.clientY;
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.track();
    });
  };

  private readonly onLeave = (event: PointerEvent) => {
    const next = event.relatedTarget as Node | null;
    if (this.button.contains(next) || this.host?.contains(next)) return;
    this.hide();
  };

  /** Measures only while the pointer is over a block that has handles. */
  private track() {
    const host = this.lastTarget?.closest(".md-gap-host") ?? null;
    if (!host || !hosts.has(host) || !host.isConnected) return this.hide();
    const box = host.getBoundingClientRect();
    if (this.lastY < box.top + edge) this.show(host, "before", box);
    else if (this.lastY > box.bottom - edge) this.show(host, "after", box);
    else this.hide();
  }

  private show(host: Element, side: Side, box: DOMRect) {
    if (this.host === host && this.side === side && this.button.isConnected) return;
    this.host = host;
    this.side = side;
    const label = side === "before" ? "Add paragraph above" : "Add paragraph below";
    this.button.className = `md-gap-handle is-${side}`;
    this.button.setAttribute("aria-label", label);
    this.button.dataset.tooltip = label;
    const origin = this.layer.getBoundingClientRect();
    const { style } = this.button;
    style.left = `${box.left - origin.left}px`;
    style.width = `${box.width}px`;
    style.top = `${(side === "before" ? box.top : box.bottom) - origin.top}px`;
    if (!this.button.isConnected) this.layer.append(this.button);
  }

  private hide() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.host = null;
    this.button.remove();
  }

  private insert() {
    const pos = this.host ? hosts.get(this.host)?.() : undefined;
    const node = pos === undefined ? null : this.view.state.doc.nodeAt(pos);
    const { side } = this;
    this.hide();
    if (pos === undefined || !node) return;
    insertParagraphAt(this.view, side === "before" ? pos : pos + node.nodeSize);
  }

  /** The block may have moved: the next pointer move places the handle again. */
  update(view: EditorView, prev: EditorView["state"]) {
    if (view.state.doc !== prev.doc) this.hide();
  }

  destroy() {
    this.hide();
    this.view.dom.removeEventListener("pointermove", this.onMove);
    this.view.dom.removeEventListener("pointerleave", this.onLeave);
  }
}
