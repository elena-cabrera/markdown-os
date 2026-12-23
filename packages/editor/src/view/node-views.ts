import type { Node } from "prosemirror-model";
import type { EditorView, NodeView, NodeViewConstructor } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { h } from "../ui/dom.ts";
import { CodeBlockView } from "./code-block-view.ts";
import { HtmlView } from "./html-view.ts";
import { ImageView } from "./image-view.ts";
import { ListItemView } from "./list-item-view.ts";
import { MathView } from "./math-view.ts";
import { MermaidView } from "./mermaid-view.ts";
import { footnoteRefView, SourceBlockView } from "./source-view.ts";

/** A table inside a horizontally scrolling wrapper, so wide tables never widen the page. */
function tableView(node: Node): NodeView {
  const contentDOM = h("tbody");
  const dom = h("div", { class: "md-table" }, h("table", {}, contentDOM));
  return {
    dom,
    contentDOM,
    update: (next) => next.type === node.type,
    ignoreMutation: (mutation) =>
      mutation.type !== "selection" && !contentDOM.contains(mutation.target),
  };
}

export function nodeViews(context: EditorContext): Record<string, NodeViewConstructor> {
  type Pos = () => number | undefined;
  return {
    code_block: (node, view: EditorView, getPos: Pos) =>
      new CodeBlockView(node, view, getPos, context),
    mermaid: (node, view, getPos: Pos) => new MermaidView(node, view, getPos, context),
    math_block: (node, view, getPos: Pos) => new MathView(node, view, getPos, context, true),
    math_inline: (node, view, getPos: Pos) => new MathView(node, view, getPos, context, false),
    html_block: (node, view, getPos: Pos) => new HtmlView(node, view, getPos, context, true),
    html_inline: (node, view, getPos: Pos) => new HtmlView(node, view, getPos, context, false),
    source_block: (node, view, getPos: Pos) => new SourceBlockView(node, view, getPos, context),
    footnote_ref: (node) => footnoteRefView(node),
    image: (node) => new ImageView(node, context),
    list_item: (node, view, getPos: Pos) => new ListItemView(node, view, getPos),
    table: (node) => tableView(node),
  };
}
