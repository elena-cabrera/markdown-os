import { DOMParser, type Mark, type Node, type TagParseRule } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { writableUrl } from "../markdown/destinations.ts";
import { schema } from "../schema.ts";

const { link } = schema.marks;

/** The mark ProseMirror rendered `dom` for, when it is one of its elements. */
function renderedMark(dom: HTMLElement): Mark | undefined {
  return (dom as { pmViewDesc?: { mark?: Mark } }).pmViewDesc?.mark;
}

/**
 * The link of the block being edited that `dom`, a copy the browser made, stands for: of those
 * with its text, if any, the nearest to its place. A link written as its address fits only a
 * copy with that text.
 */
function copiedLink(dom: HTMLElement, view: EditorView): Mark | null {
  const { doc, selection } = view.state;
  const at = doc.resolve(view.posAtDOM(dom, 0));
  const $pos = at.parent.inlineContent ? at : selection.$from;
  const href = writableUrl(dom.getAttribute("href") ?? "");
  let best: Node | undefined;
  let least = Number.POSITIVE_INFINITY;
  $pos.parent.forEach((node, offset) => {
    const mark = link.isInSet(node.marks);
    if (!mark || writableUrl(mark.attrs.href) !== href) return;
    const from = $pos.start() + offset;
    const gap = Math.max(from - $pos.pos, $pos.pos - from - node.nodeSize, 0);
    const rank = gap + (node.text === dom.textContent ? 0 : doc.content.size);
    if (rank <= least) [best, least] = [node, rank];
  });
  const mark = best && link.isInSet(best.marks);
  const kind = mark?.attrs.kind;
  if ((kind === "bare" || kind === "autolink") && best?.text !== dom.textContent) return null;
  return mark ?? null;
}

/**
 * Reads back what the browser itself changed in the document, as typing does. A tag says
 * nothing of how the author wrote a mark (`_` or `*`, `[text][ref]` or `[text](url)`), so the
 * marks around the change are looked up instead of read.
 */
export function domParser(view: () => EditorView): DOMParser {
  const rendered = Object.values(schema.marks).map(
    (type): TagParseRule => ({
      tag: "*",
      mark: type.name,
      getAttrs: (dom) => {
        const mark = renderedMark(dom);
        return mark?.type === type && mark.attrs;
      },
    }),
  );
  const copied: TagParseRule = {
    tag: "a[href]",
    mark: link.name,
    getAttrs: (dom) => copiedLink(dom, view())?.attrs ?? false,
  };
  return new DOMParser(schema, [...rendered, copied, ...DOMParser.fromSchema(schema).rules]);
}
