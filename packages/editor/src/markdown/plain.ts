import { Fragment, type Node } from "prosemirror-model";
import { schema } from "../schema.ts";
import { tagged } from "./html-tags.ts";
import { sourceParagraph } from "./reading.ts";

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

/** The text an inline atom shows, or null for a line break. */
function shownText(node: Node): string | null {
  switch (node.type.name) {
    case "image":
      return node.attrs.alt;
    case "math_inline":
      return node.attrs.tex;
    case "html_inline":
      return node.attrs.html;
    case "footnote_ref":
      return `[^${node.attrs.label}]`;
    default:
      return null;
  }
}

/**
 * Only what a reader sees of a leaf: a textblock with unmarked text and line breaks, the text
 * of its atoms and HTML tags in their place; raw HTML and definitions as a paragraph of their
 * source.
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
    const shown =
      typeof piece === "string" ? piece : piece.isText ? (piece.text as string) : shownText(piece);
    if (shown === null) children.push((piece as Node).mark([]));
    else if (shown) children.push(schema.text(shown));
  }
  return node.copy(Fragment.from(children));
}
