import type { Node } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { copyText, flashCopied, h, iconButton } from "../ui/dom.ts";
import { laysOutInParts } from "./deferred-layout.ts";
import { registerGapHost } from "./gap-handles.ts";
import { loadAllMathFonts, renderMath } from "./lazy/math.ts";
import { deleteNodeAt, setNodeAttrs } from "./node-actions.ts";

/** Display or inline math, rendered with KaTeX when near the viewport, edited in a form. */
export class MathView implements NodeView {
  readonly dom: HTMLElement;
  private readonly output: HTMLElement;
  private rendered: string | null = null;
  private pointerDown: { x: number; y: number } | null = null;

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly context: EditorContext,
    private readonly display: boolean,
  ) {
    this.output = h(display ? "div" : "span", { class: "md-math-output" }, this.tex);
    if (display) {
      this.dom = h("div", { class: "md-math md-gap-host", contenteditable: "false" }, this.output);
      registerGapHost(this.dom, getPos);
    } else {
      this.dom = h("span", { class: "md-math-inline", contenteditable: "false" }, this.output);
    }
    context.visibility.whenNear(this.dom, () => {
      this.addControls();
      void this.render();
    });
  }

  /** Controls are made when the equation first comes near the viewport. */
  private addControls() {
    // A click (not the end of a drag) on the formula opens the editor.
    this.output.addEventListener("mousedown", (event) => {
      this.pointerDown = { x: event.clientX, y: event.clientY };
    });
    this.output.addEventListener("click", (event) => {
      const start = this.pointerDown;
      this.pointerDown = null;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 4)
        void this.edit();
    });
    if (!this.display) return;
    const copy = iconButton({
      icon: "copy",
      label: "Copy LaTeX",
      onClick: () => copyText(this.tex).then(() => flashCopied(copy, "Copy LaTeX")),
    });
    this.dom.append(
      h(
        "div",
        { class: "md-math-actions" },
        iconButton({
          icon: "trash",
          label: "Remove equation",
          className: "md-danger",
          onClick: () => deleteNodeAt(this.view, this.getPos()),
        }),
        iconButton({ icon: "edit", label: "Edit equation", onClick: () => this.edit() }),
        copy,
      ),
    );
  }

  private get tex(): string {
    return this.node.attrs.tex;
  }

  private async render() {
    const tex = this.tex;
    if (this.rendered === tex) return;
    this.rendered = tex;
    // Fonts that arrive one by one would each make WebKit lay out the long document again.
    if (laysOutInParts(this.view.state.doc)) loadAllMathFonts();
    const result = await renderMath(tex, this.display);
    if (this.rendered !== tex) return;
    if ("html" in result) {
      this.output.innerHTML = result.html;
      this.output.classList.remove("md-math-error");
      this.output.removeAttribute("title");
    } else {
      this.output.textContent = this.display ? `Invalid LaTeX:\n${tex}` : tex;
      this.output.classList.add("md-math-error");
      this.output.title = result.error;
    }
  }

  private async edit() {
    const result = await this.context.ask(this.view, {
      title: this.display ? "Edit display equation" : "Edit inline equation",
      fields: [{ name: "tex", label: "Source", value: this.tex, multiline: true }],
      submitLabel: "Apply",
    });
    if (result && result.tex !== this.tex)
      setNodeAttrs(this.view, this.getPos(), { tex: result.tex });
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    if (this.rendered !== null && this.rendered !== this.tex) void this.render();
    return true;
  }

  stopEvent(event: Event): boolean {
    return Boolean((event.target as HTMLElement).closest?.("button"));
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy() {
    this.context.visibility.forget(this.dom);
  }
}
