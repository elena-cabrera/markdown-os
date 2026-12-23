import type { Node } from "prosemirror-model";
import type { NodeView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { h } from "../ui/dom.ts";
import { icons } from "../ui/icons.ts";

/** An image loaded through `host.imageUrl`, with a visible state when it cannot load. */
export class ImageView implements NodeView {
  readonly dom: HTMLElement;
  private readonly img: HTMLImageElement;

  constructor(
    private node: Node,
    private readonly context: EditorContext,
  ) {
    this.img = h("img", { loading: "lazy", decoding: "async", draggable: "false" });
    this.img.addEventListener("error", () => this.dom.classList.add("is-broken"));
    this.img.addEventListener("load", () => this.dom.classList.remove("is-broken"));
    const broken = h("span", { class: "md-image-broken", "aria-hidden": "true" });
    broken.innerHTML = icons.brokenImage;
    this.dom = h("span", { class: "md-image" }, this.img, broken);
    this.render();
  }

  private render() {
    const { src, alt, title, width, height } = this.node.attrs;
    this.dom.classList.remove("is-broken");
    this.img.src = this.context.host.imageUrl(src);
    this.img.alt = alt;
    this.dom.dataset.alt = alt || src;
    for (const [name, value] of [
      ["title", title],
      ["width", width],
      ["height", height],
    ] as const) {
      if (value) this.img.setAttribute(name, value);
      else this.img.removeAttribute(name);
    }
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    const changed = node.attrs !== this.node.attrs;
    this.node = node;
    if (changed) this.render();
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }
}
