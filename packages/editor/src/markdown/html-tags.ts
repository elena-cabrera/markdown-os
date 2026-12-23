import type { Mark, Node } from "prosemirror-model";
import { INLINE_HTML_TAGS } from "../schema.ts";

const OPEN_TAG = /^<([A-Za-z][A-Za-z0-9-]*)(?:\s[^>]*)?(?<!\/)>$/;
const CLOSE_TAG = /^<\/([A-Za-z][A-Za-z0-9-]*)\s*>$/;

/** One inline item as tag pairing sees it: raw HTML, text, or something else. */
export interface TagItem {
  html: string | null;
  text: boolean;
}

/** The tag an inline HTML opening tag opens, when it is one that becomes a mark. */
export function markTag(html: string): string | null {
  const tag = OPEN_TAG.exec(html)?.[1]?.toLowerCase();
  return tag && INLINE_HTML_TAGS.has(tag) ? tag : null;
}

/**
 * Index of the item closing the tag `tag` opened at `index`, or -1. An element with no text
 * inside has nothing to carry a mark, so its tags stay raw HTML.
 */
export function closingTag(items: readonly TagItem[], index: number, tag: string): number {
  let depth = 0;
  let text = false;
  for (let i = index + 1; i < items.length; i++) {
    const { html, text: isText } = items[i] as TagItem;
    if (isText) text = true;
    if (html === null) continue;
    if (OPEN_TAG.exec(html)?.[1]?.toLowerCase() === tag) depth++;
    else if (CLOSE_TAG.exec(html)?.[1]?.toLowerCase() === tag) {
      if (depth === 0) return text ? i : -1;
      depth--;
    }
  }
  return -1;
}

/** The HTML of a raw tag: a tag mark's string or an `html_inline` node. */
function rawHtml(piece: Node | string): string {
  if (typeof piece === "string") return piece;
  return piece.type.name === "html_inline" ? piece.attrs.html : "";
}

/**
 * Inline nodes with their HTML tag marks as the raw tags they render as (strings; raw tags
 * already written as atoms stay nodes, with their formatting), nested as HTML must be: of tags
 * opening together the longer one goes outside. Tags around the same text nest either way, so
 * the order of a node's tag marks does not matter. A tag closed and opened again right away (a
 * mark split where it crossed another) is one.
 */
export function tagged(children: readonly Node[]): (Node | string)[] {
  const tagsAt = (i: number) =>
    (children[i]?.marks ?? []).filter((mark) => mark.type.name === "html_tag");
  const runEnd = (tag: Mark, i: number) => {
    let end = i;
    while (end < children.length && tag.isInSet(tagsAt(end))) end++;
    return end;
  };
  const out: (Node | string)[] = [];
  const emit = (piece: Node | string) => {
    const last = out[out.length - 1];
    const close = /^<\/([a-z][a-z0-9]*)>$/i.exec(last === undefined ? "" : rawHtml(last))?.[1];
    if (close && rawHtml(piece).toLowerCase() === `<${close.toLowerCase()}>`) out.pop();
    else out.push(piece);
  };
  let open: Mark[] = [];
  for (let i = 0; i <= children.length; i++) {
    const next = tagsAt(i);
    // Closing a tag closes the ones opened inside it; those still going on open again.
    const first = open.findIndex((tag) => !tag.isInSet(next));
    if (first >= 0) {
      for (const tag of open.slice(first).reverse()) out.push(tag.attrs.close);
      open = open.slice(0, first);
    }
    const opening = next
      .filter((tag) => !tag.isInSet(open))
      .sort((a, b) => runEnd(b, i) - runEnd(a, i));
    for (const tag of opening) emit(tag.attrs.open);
    open.push(...opening);
    const child = children[i];
    if (child?.type.name === "html_inline") emit(child);
    else if (child) out.push(child);
  }
  return out;
}
