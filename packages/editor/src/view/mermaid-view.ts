import type { Node } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { h, iconButton } from "../ui/dom.ts";
import { registerGapHost } from "./gap-handles.ts";
import { renderDiagram } from "./lazy/diagram.ts";
import { deleteNodeAt, setNodeAttrs } from "./node-actions.ts";

const zoomStep = 1.2;
const minZoom = 0.25;
const maxZoom = 4;

/** A mermaid diagram: rendered lazily, with inline zoom, fullscreen, edit and delete. */
export class MermaidView implements NodeView {
  readonly dom: HTMLElement;
  private readonly canvas: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly toolbar: HTMLElement;
  private zoom = 1;
  private rendered: string | null = null;
  private readonly offTheme: () => void;

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly context: EditorContext,
  ) {
    this.toolbar = h("div", { class: "md-block-toolbar" });
    this.stage = h("div", { class: "md-mermaid-stage" });
    this.canvas = h("div", { class: "md-mermaid-canvas" }, this.stage);
    this.dom = h(
      "div",
      { class: "md-mermaid md-gap-host", contenteditable: "false" },
      this.toolbar,
      this.canvas,
    );
    this.whenNear();
    registerGapHost(this.dom, getPos);
    this.offTheme = context.onTheme(() => {
      this.rendered = null;
      this.whenNear();
    });
  }

  private whenNear() {
    this.context.visibility.whenNear(this.dom, () => {
      if (!this.toolbar.firstChild) this.addControls();
      void this.render();
    });
  }

  /** Buttons are made when the diagram first comes near the viewport. */
  private addControls() {
    this.toolbar.append(
      iconButton({ icon: "edit", label: "Edit diagram", onClick: () => this.edit() }),
      iconButton({
        icon: "fullscreen",
        label: "View diagram fullscreen",
        onClick: () => this.openFullscreen(),
      }),
      iconButton({
        icon: "trash",
        label: "Remove diagram",
        className: "md-danger",
        onClick: () => deleteNodeAt(this.view, this.getPos()),
      }),
    );
    this.canvas.append(
      h(
        "div",
        { class: "md-zoom-controls" },
        iconButton({
          icon: "plus",
          label: "Zoom in",
          onClick: () => this.setZoom(this.zoom * zoomStep),
        }),
        iconButton({ icon: "resetZoom", label: "Reset view", onClick: () => this.setZoom(1) }),
        iconButton({
          icon: "minus",
          label: "Zoom out",
          onClick: () => this.setZoom(this.zoom / zoomStep),
        }),
      ),
    );
  }

  private async render() {
    const source: string = this.node.attrs.code;
    const key = `${this.context.theme}\u0000${source}`;
    if (this.rendered === key) return;
    this.rendered = key;
    const result = await renderDiagram(source, this.context.theme);
    if (this.rendered !== key) return;
    this.zoom = 1;
    this.stage.style.transform = "";
    if ("error" in result) {
      this.stage.replaceChildren(
        h("div", { class: "md-mermaid-error" }, `Invalid mermaid syntax:\n${source}`),
      );
      return;
    }
    this.stage.innerHTML = result.svg;
    this.fit(result.width, result.height);
  }

  /** Fit the canvas width and the --mermaid-max-height, never upscaling. */
  private fit(width: number, height: number) {
    const svg = this.stage.querySelector("svg");
    if (!svg || !width || !height) return;
    const style = getComputedStyle(this.canvas);
    const maxHeight = Number.parseFloat(style.maxHeight) || 420;
    const gutters = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
    const scale = Math.min(
      1,
      (this.canvas.clientWidth - gutters) / width,
      Math.max(120, maxHeight - 20) / height,
    );
    svg.style.width = `${Math.round(width * scale)}px`;
    svg.style.height = `${Math.round(height * scale)}px`;
  }

  private setZoom(zoom: number) {
    this.zoom = Math.min(maxZoom, Math.max(minZoom, zoom));
    this.stage.style.transform = this.zoom === 1 ? "" : `scale(${this.zoom})`;
  }

  private async edit() {
    const result = await this.context.ask(this.view, {
      title: "Edit Mermaid diagram",
      fields: [{ name: "code", label: "Source", value: this.node.attrs.code, multiline: true }],
      submitLabel: "Apply",
    });
    if (result && result.code !== this.node.attrs.code)
      setNodeAttrs(this.view, this.getPos(), { code: result.code });
  }

  private async openFullscreen() {
    const { openDiagramViewer } = await import("./diagram-viewer.ts");
    openDiagramViewer(this.node.attrs.code, this.context.theme);
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    const changed = node.attrs.code !== this.node.attrs.code;
    this.node = node;
    if (changed) {
      this.rendered = null;
      this.whenNear();
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    const target = event.target as HTMLElement;
    return Boolean(target.closest?.("button, .md-mermaid-canvas"));
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy() {
    this.offTheme();
    this.context.visibility.forget(this.dom);
  }
}
