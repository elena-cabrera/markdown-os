import { Fragment, type Node } from "prosemirror-model";
import { schema } from "../schema.ts";
import { tagged } from "./html-tags.ts";
import { readsAsTag, sourceParagraph } from "./reading.ts";

/** `node` (a textblock) with the marks named `names` taken off its content; itself if it has none. */
export function withoutMarks(node: Node, names: readonly string[]): Node {
  if (!node.inlineContent || !names.length) return node;
  let changed = false;
  const children: Node[] = [];
  node.forEach((child) => {
    const marks = child.marks.filter((mark) => !names.includes(mark.type.name));
    changed ||= marks.length !== child.marks.length;
    children.push(marks.length === child.marks.length ? child : child.mark(marks));
  });
  return changed ? node.copy(Fragment.from(children)) : node;
}

/** The text an atom shows when its formatting is given up, or null to keep the atom. */
function shownText(node: Node): string | null {
  switch (node.type.name) {
    case "math_inline":
      return node.attrs.tex;
    case "footnote_ref":
      return `[^${node.attrs.label}]`;
    case "html_inline":
      return readsAsTag(node.attrs.html) ? null : node.attrs.html;
    default:
      return null;
  }
}

/**
 * Only what a reader sees of a leaf, with no formatting: a textblock with unmarked text, line
 * breaks, images and HTML tags (tag marks as raw tags), and as text math (its TeX), footnote
 * references (`[^label]`) and inline HTML that is no tag (its source); raw HTML and definitions
 * as a paragraph of their source.
 */
export function plainInline(node: Node): Node {
  if (node.type.name === "html_block" || node.type.name === "source_block")
    return sourceParagraph(node);
  const children: Node[] = [];
  const inline: Node[] = [];
  node.forEach((child) => {
    inline.push(child);
  });
  for (const piece of tagged(inline)) {
    if (typeof piece === "string") {
      children.push(schema.nodes.html_inline.create({ html: piece }));
      continue;
    }
    const shown = piece.isText ? (piece.text as string) : shownText(piece);
    if (shown === null) children.push(piece.mark([]));
    else if (shown) children.push(schema.text(shown));
  }
  return node.copy(Fragment.from(children));
}
