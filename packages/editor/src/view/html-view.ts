import type { Node } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { h } from "../ui/dom.ts";
import { isModClick } from "../ui/shortcuts.ts";
import { sanitizeHtml } from "./lazy/sanitize.ts";
import { setNodeAttrs } from "./node-actions.ts";
import { isExternalHref } from "./urls.ts";

/**
 * Raw HTML (`html_block`, `html_inline`). Shown sanitised when that leaves something visible
 * (a `<details>`, a `<kbd>`, an image); otherwise, as for comments and lone tags, shown quietly
 * as source. A block is edited as source in a form.
 */
export class HtmlView implements NodeView {
  readonly dom: HTMLElement;
  private rendered: string | null = null;

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly context: EditorContext,
    block: boolean,
  ) {
    this.dom = h(block ? "div" : "span", {
      class: block ? "md-html" : "md-html-inline",
      contenteditable: "false",
    });
    this.showSource();
    if (block) this.dom.addEventListener("dblclick", () => void this.edit());
    this.dom.addEventListener("click", (event) => {
      const link = (event.target as HTMLElement).closest?.("a");
      if (!link) return;
      event.preventDefault();
      const href = link.getAttribute("href") ?? "";
      if (isModClick(event) && isExternalHref(href)) this.context.host.openLink(href);
    });
    context.visibility.whenNear(this.dom, () => void this.render());
  }

  private get html(): string {
    return this.node.attrs.html;
  }

  private showSource() {
    this.dom.classList.add("is-source");
    this.dom.textContent = this.html;
  }

  private async render() {
    const html = this.html;
    this.rendered = html;
    const clean = await sanitizeHtml(html);
    if (this.rendered !== html) return;
    const holder = h("template");
    holder.innerHTML = clean;
    const visible =
      holder.content.textContent?.trim() || holder.content.querySelector("img, hr, br, svg, video");
    if (!visible) {
      this.showSource();
      return;
    }
    this.dom.classList.remove("is-source");
    this.dom.replaceChildren(holder.content);
  }

  private async edit() {
    const result = await this.context.ask(this.view, {
      title: "Edit HTML",
      fields: [{ name: "html", label: "Source", value: this.html, multiline: true }],
      submitLabel: "Apply",
    });
    if (result && result.html !== this.html)
      setNodeAttrs(this.view, this.getPos(), { html: result.html });
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    const changed = node.attrs.html !== this.node.attrs.html;
    this.node = node;
    if (changed) {
      this.showSource();
      if (this.rendered !== null) void this.render();
    }
    return true;
  }

  /** Links and form controls inside the rendered HTML must not act on the editor. */
  stopEvent(event: Event): boolean {
    return event.type === "click" && Boolean((event.target as HTMLElement).closest?.("a, summary"));
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy() {
    this.context.visibility.forget(this.dom);
  }
}
