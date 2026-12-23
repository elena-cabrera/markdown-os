import { DOMParser, type Mark, type TagParseRule } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import { writableUrl } from "../markdown/destinations.ts";
import { schema } from "../schema.ts";

const { link } = schema.marks;

/** The mark ProseMirror rendered `dom` for, when it is one of its elements. */
function renderedMark(dom: HTMLElement): Mark | undefined {
  return (dom as { pmViewDesc?: { mark?: Mark } }).pmViewDesc?.mark;
}

/** The link of the block being edited that `dom`, a copy the browser made, stands for. */
function copiedLink(dom: HTMLElement, state: EditorState): Mark | null {
  const href = writableUrl(dom.getAttribute("href") ?? "");
  let found: Mark | null = null;
  state.selection.$from.parent.forEach((node) => {
    const own = link.isInSet(node.marks);
    if (own && writableUrl(own.attrs.href) === href && (!found || node.text === dom.textContent))
      found = own;
  });
  return found;
}

/**
 * Reads back what the browser itself changed in the document, as typing does. A tag says
 * nothing of how the author wrote a mark (`_` or `*`, `[text][ref]` or `[text](url)`), so the
 * marks around the change are looked up instead of read.
 */
export function domParser(state: () => EditorState): DOMParser {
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
    getAttrs: (dom) => copiedLink(dom, state())?.attrs ?? false,
  };
  return new DOMParser(schema, [...rendered, copied, ...DOMParser.fromSchema(schema).rules]);
}
