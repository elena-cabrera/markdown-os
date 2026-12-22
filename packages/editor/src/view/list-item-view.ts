import type { Node } from "prosemirror-model";
import type { EditorView, NodeView, ViewMutationRecord } from "prosemirror-view";
import { h } from "../ui/dom.ts";
import { setNodeAttrs } from "./node-actions.ts";

/** A list item; task items get a clickable checkbox outside the editable content. */
export class ListItemView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly checkbox: HTMLInputElement | null = null;

  constructor(
    private node: Node,
    view: EditorView,
    getPos: () => number | undefined,
  ) {
    const checked: boolean | null = node.attrs.checked;
    if (checked === null) {
      this.dom = this.contentDOM = h("li");
      return;
    }
    this.checkbox = h("input", {
      type: "checkbox",
      contenteditable: "false",
      "aria-label": "Done",
    });
    this.checkbox.checked = checked;
    this.checkbox.addEventListener("mousedown", (event) => event.preventDefault());
    this.checkbox.addEventListener("change", () => {
      setNodeAttrs(view, getPos(), { checked: this.checkbox?.checked ?? false });
    });
    this.contentDOM = h("div", { class: "md-task-content" });
    this.dom = h(
      "li",
      { class: "md-task", "data-checked": String(checked) },
      this.checkbox,
      this.contentDOM,
    );
  }

  update(node: Node): boolean {
    if (
      node.type !== this.node.type ||
      (node.attrs.checked === null) !== (this.node.attrs.checked === null)
    ) {
      return false;
    }
    this.node = node;
    if (this.checkbox) {
      this.checkbox.checked = node.attrs.checked;
      this.dom.dataset.checked = String(node.attrs.checked);
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.target === this.checkbox;
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === "selection" || !this.checkbox) return false;
    return !this.contentDOM.contains(mutation.target);
  }
}
