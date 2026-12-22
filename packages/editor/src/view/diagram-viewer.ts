import type { ThemeId } from "../types.ts";
import { h, iconButton } from "../ui/dom.ts";
import { renderDiagram } from "./lazy/diagram.ts";

const minScale = 0.2;
const maxScale = 40;
const buttonStep = 1.2;

let closeCurrent: (() => void) | null = null;

/**
 * Fullscreen diagram viewer: fitted and centred, drag to pan, wheel and double-click to zoom,
 * Esc, ✕ or a click on the backdrop to close. Focus returns to where it was.
 */
export function openDiagramViewer(source: string, theme: ThemeId) {
  closeCurrent?.();
  const previousFocus = document.activeElement as HTMLElement | null;
  const content = h(
    "div",
    { class: "md-viewer-content" },
    h("div", { class: "md-spinner", role: "status", "aria-label": "Loading" }),
  );
  const stage = h("div", { class: "md-viewer-stage" });
  const overlay = h("div", { class: "md-viewer-overlay" });
  const close = () => {
    overlay.remove();
    modal.remove();
    document.removeEventListener("keydown", onKey, true);
    closeCurrent = null;
    previousFocus?.focus({ preventScroll: true });
  };
  const closeButton = iconButton({
    icon: "close",
    label: "Close (Esc)",
    className: "md-viewer-close",
    onClick: close,
  });
  const zoom = new PanZoom(content, stage);
  const modal = h(
    "div",
    {
      class: "md-viewer",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Fullscreen diagram viewer",
    },
    h("div", { class: "md-viewer-toolbar" }, closeButton),
    h(
      "div",
      { class: "md-viewer-canvas" },
      content,
      h(
        "div",
        { class: "md-zoom-controls" },
        iconButton({ icon: "plus", label: "Zoom in", onClick: () => zoom.zoomBy(buttonStep) }),
        iconButton({ icon: "resetZoom", label: "Reset view", onClick: () => zoom.fit() }),
        iconButton({
          icon: "minus",
          label: "Zoom out",
          onClick: () => zoom.zoomBy(1 / buttonStep),
        }),
      ),
    ),
  );
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  overlay.addEventListener("click", close);
  document.addEventListener("keydown", onKey, true);
  document.body.append(overlay, modal);
  closeButton.tabIndex = 0;
  closeButton.focus();
  closeCurrent = close;

  void renderDiagram(source, theme).then((result) => {
    if (closeCurrent !== close) return;
    if ("error" in result) {
      content.replaceChildren(
        h("div", { class: "md-mermaid-error" }, "Unable to render diagram in fullscreen view."),
      );
      return;
    }
    stage.innerHTML = result.svg;
    content.replaceChildren(stage);
    zoom.setSize(result.width, result.height);
    zoom.fit();
  });
}

/** Pan and zoom of one element with a CSS transform. */
class PanZoom {
  private scale = 1;
  private x = 0;
  private y = 0;
  private width = 1;
  private height = 1;

  constructor(
    private readonly frame: HTMLElement,
    private readonly stage: HTMLElement,
  ) {
    frame.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
      },
      { passive: false },
    );
    frame.addEventListener("dblclick", (event) =>
      this.zoomAt(event.shiftKey ? 0.5 : 2, event.clientX, event.clientY),
    );
    frame.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const startX = event.clientX - this.x;
      const startY = event.clientY - this.y;
      frame.setPointerCapture(event.pointerId);
      frame.classList.add("is-panning");
      const move = (e: PointerEvent) => {
        this.x = e.clientX - startX;
        this.y = e.clientY - startY;
        this.apply();
      };
      const up = () => {
        frame.classList.remove("is-panning");
        frame.removeEventListener("pointermove", move);
        frame.removeEventListener("pointerup", up);
        frame.removeEventListener("pointercancel", up);
      };
      frame.addEventListener("pointermove", move);
      frame.addEventListener("pointerup", up);
      frame.addEventListener("pointercancel", up);
    });
  }

  setSize(width: number, height: number) {
    this.width = width || 1;
    this.height = height || 1;
    const svg = this.stage.querySelector("svg");
    if (svg) {
      svg.style.width = `${this.width}px`;
      svg.style.height = `${this.height}px`;
    }
  }

  fit() {
    const box = this.frame.getBoundingClientRect();
    const padding = 32;
    this.scale = this.clamp(
      Math.min((box.width - padding) / this.width, (box.height - padding) / this.height),
    );
    this.x = (box.width - this.width * this.scale) / 2;
    this.y = (box.height - this.height * this.scale) / 2;
    this.apply();
  }

  zoomBy(factor: number) {
    const box = this.frame.getBoundingClientRect();
    this.zoomAt(factor, box.left + box.width / 2, box.top + box.height / 2);
  }

  private zoomAt(factor: number, clientX: number, clientY: number) {
    const box = this.frame.getBoundingClientRect();
    const next = this.clamp(this.scale * factor);
    const px = clientX - box.left;
    const py = clientY - box.top;
    this.x = px - ((px - this.x) * next) / this.scale;
    this.y = py - ((py - this.y) * next) / this.scale;
    this.scale = next;
    this.apply();
  }

  private clamp(scale: number) {
    return Math.min(maxScale, Math.max(minScale, scale));
  }

  private apply() {
    this.stage.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }
}
