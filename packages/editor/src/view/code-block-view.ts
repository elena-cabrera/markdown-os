import type { Node } from "prosemirror-model";
import type { EditorView, NodeView, ViewMutationRecord } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { copyText, flashCopied, h, iconButton } from "../ui/dom.ts";
import { requestHighlight } from "./code-highlight.ts";
import { registerGapHost } from "./gap-handles.ts";
import { deleteNodeAt } from "./node-actions.ts";

const highlightDelay = 150;

export function languageOf(info: string): string {
  return info.trim().split(/\s+/, 1)[0] ?? "";
}

/**
 * A code block edited in place. The header (language, copy, delete) and the line-number
 * gutter are outside the editable `code`, so they are never part of the text.
 */
export class CodeBlockView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly label: HTMLButtonElement;
  private readonly actions: HTMLElement;
  private readonly gutter: HTMLElement;
  private lines = 0;
  private near = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly context: EditorContext,
  ) {
    // The label is a button from the start, so that screen readers name it in every block.
    this.label = h("button", {
      type: "button",
      class: "md-code-language",
      "aria-label": "Change language",
      "data-tooltip": "Change language",
      tabindex: -1,
    });
    this.actions = h("span", { class: "md-code-actions" });
    this.gutter = h("div", {
      class: "md-code-gutter",
      "aria-hidden": "true",
      contenteditable: "false",
    });
    this.contentDOM = h("code");
    this.dom = h(
      "div",
      { class: "md-code-block md-gap-host" },
      h("div", { class: "md-code-header", contenteditable: "false" }, this.label, this.actions),
      h(
        "div",
        { class: "md-code-body" },
        this.gutter,
        h("pre", { spellcheck: "false" }, this.contentDOM),
      ),
    );
    this.render();
    registerGapHost(this.dom, getPos);
    context.visibility.whenNear(this.dom, () => {
      this.near = true;
      this.addControls();
      requestHighlight(this.view, this.getPos);
    });
  }

  /** Controls are made when the block first comes near the viewport: a long document has hundreds. */
  private addControls() {
    this.label.addEventListener("mousedown", (event) => event.preventDefault());
    this.label.addEventListener("click", () => this.editLanguage());
    const copy = iconButton({
      icon: "copy",
      label: "Copy code",
      onClick: () => copyText(this.node.textContent).then(() => flashCopied(copy, "Copy code")),
    });
    const remove = iconButton({
      icon: "trash",
      label: "Remove code block",
      className: "md-danger",
      onClick: () => deleteNodeAt(this.view, this.getPos()),
    });
    this.actions.append(copy, remove);
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    const changed =
      node.textContent !== this.node.textContent || node.attrs.info !== this.node.attrs.info;
    this.node = node;
    this.render();
    if (changed && this.near) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => requestHighlight(this.view, this.getPos), highlightDelay);
    }
    return true;
  }

  private render() {
    this.label.textContent = languageOf(this.node.attrs.info) || "text";
    let lines = 1;
    for (const char of this.node.textContent) if (char === "\n") lines++;
    if (lines === this.lines) return;
    this.lines = lines;
    this.gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
  }

  private async editLanguage() {
    const info: string = this.node.attrs.info;
    const language = languageOf(info);
    const result = await this.context.ask(this.view, {
      title: "Code block language",
      fields: [
        { name: "language", label: "Language", value: language, placeholder: "e.g. javascript" },
      ],
      submitLabel: "Apply",
    });
    const pos = this.getPos();
    if (!result || pos === undefined) return;
    const rest = info.trim().slice(language.length).trim();
    const next = [result.language?.trim().split(/\s+/)[0] ?? "", rest].filter(Boolean).join(" ");
    if (next === info) return;
    this.view.dispatch(this.view.state.tr.setNodeAttribute(pos, "info", next));
  }

  stopEvent(event: Event): boolean {
    return !this.contentDOM.contains(event.target as globalThis.Node);
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === "selection") return false;
    return !this.contentDOM.contains(mutation.target);
  }

  destroy() {
    clearTimeout(this.timer);
    this.context.visibility.forget(this.dom);
  }
}
