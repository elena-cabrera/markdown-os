import type { Node } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { h } from "../ui/dom.ts";
import { setNodeAttrs } from "./node-actions.ts";

/**
 * Markdown with no visual form (link reference and footnote definitions), shown quietly as
 * source. Double-click edits it.
 */
export class SourceBlockView implements NodeView {
  readonly dom: HTMLElement;

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly context: EditorContext,
  ) {
    this.dom = h("div", {
      class: "md-source",
      "data-kind": node.attrs.kind,
      contenteditable: "false",
    });
    this.dom.textContent = node.attrs.source;
    this.dom.addEventListener("dblclick", () => void this.edit());
  }

  private async edit() {
    const result = await this.context.ask(this.view, {
      title: this.node.attrs.kind === "footnote" ? "Edit footnote" : "Edit link reference",
      fields: [{ name: "source", label: "Source", value: this.node.attrs.source, multiline: true }],
      submitLabel: "Apply",
    });
    if (result && result.source !== this.node.attrs.source) {
      setNodeAttrs(this.view, this.getPos(), { source: result.source });
    }
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    if (node.attrs.source !== this.node.attrs.source) this.dom.textContent = node.attrs.source;
    this.node = node;
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }
}

/** `[^label]`: a superscript label. */
export function footnoteRefView(node: Node): NodeView {
  const dom = h(
    "sup",
    { class: "md-footnote-ref", contenteditable: "false" },
    String(node.attrs.label),
  );
  return { dom, ignoreMutation: () => true };
}
