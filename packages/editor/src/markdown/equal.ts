import { type Attrs, type Mark, type Node, Mark as PMMark } from "prosemirror-model";
import { inlineChildren } from "./expel.ts";
import { tagged } from "./html-tags.ts";

/**
 * Attributes that record how something was written rather than what it is. Two documents that
 * differ only in these (and in block ids and `literal` marks) render the same.
 */
const MARKUP_ATTRS = new Set([
  "sid",
  "markup",
  "marker",
  "delim",
  "fence",
  "style",
  "tight",
  "kind",
  "ref",
  "open",
  "close",
]);

/** An image also keeps the HTML tag it was written as. */
const IMAGE_MARKUP = new Set([...MARKUP_ATTRS, "html"]);

function sameAttrs(a: Attrs, b: Attrs, ignored: ReadonlySet<string> = MARKUP_ATTRS): boolean {
  for (const key of Object.keys(a)) {
    if (!ignored.has(key) && a[key] !== b[key] && JSON.stringify(a[key]) !== JSON.stringify(b[key]))
      return false;
  }
  return true;
}

function meaningfulMarks(marks: readonly Mark[]): readonly Mark[] {
  return marks.filter((mark) => mark.type.name !== "literal");
}

/** Same marks in any order (two HTML tags around the same text can nest either way). */
function sameMarks(a: readonly Mark[], b: readonly Mark[]): boolean {
  const left = meaningfulMarks(a);
  const right = [...meaningfulMarks(b)];
  if (left.length !== right.length) return false;
  return left.every((mark) => {
    const i = right.findIndex(
      (other) => other.type === mark.type && sameAttrs(mark.attrs, other.attrs),
    );
    return i >= 0 && right.splice(i, 1).length === 1;
  });
}

type InlineItem =
  | { text: string; marks: readonly Mark[] }
  | { node: Node }
  | { html: string; marks: readonly Mark[] };

/**
 * Inline content with adjacent text merged when it only differed in `literal` marks, and HTML
 * tags as the raw tags they render as (a tag mark over a space and two tags around a line break
 * are the same). A soft break is a space written as a line break, so it compares as one.
 */
function inlineItems(parent: Node): InlineItem[] {
  const items: InlineItem[] = [];
  for (const piece of tagged(inlineChildren(parent, true))) {
    if (typeof piece === "string") {
      items.push({ html: piece, marks: [] });
      continue;
    }
    const child = piece.mark(piece.marks.filter((mark) => mark.type.name !== "html_tag"));
    const last = items[items.length - 1];
    const text = child.type.name === "soft_break" ? " " : child.text;
    if (text !== undefined && last && "text" in last && sameMarks(last.marks, child.marks)) {
      last.text += text;
    } else if (text !== undefined) items.push({ text, marks: child.marks });
    else if (child.type.name === "html_inline")
      items.push({ html: child.attrs.html, marks: child.marks });
    else items.push({ node: child });
  }
  trimEdge(items, 0, /^[ \t]+/);
  trimEdge(items, items.length - 1, /[ \t]+$/);
  return items;
}

/** Drops unmarked whitespace at an edge of a block: markdown cannot hold it, so it is not content. */
function trimEdge(items: InlineItem[], index: number, pattern: RegExp): void {
  const item = items[index];
  if (!item || !("text" in item) || meaningfulMarks(item.marks).length > 0) return;
  item.text = item.text.replace(pattern, "");
  if (item.text === "") items.splice(index, 1);
}

/**
 * Marks of an inline node that markdown can write: a line break has no formatting, and nothing
 * but text can be inside a code span.
 */
function writable(node: Node): readonly Mark[] {
  return node.type.name === "hard_break" ? [] : withoutCode(node.marks);
}

function withoutCode(marks: readonly Mark[]): readonly Mark[] {
  return marks.filter((mark) => mark.type.name !== "code");
}

/**
 * Attributes of an inline atom. A line break inside TeX or an HTML tag is a space, and a heading
 * or a cell can only write it as one.
 */
function atomAttrs(node: Node): Attrs {
  if (node.type.name === "math_inline") return { ...node.attrs, tex: oneLine(node.attrs.tex) };
  return node.attrs;
}

function oneLine(source: string): string {
  return source.replace(/[ \t]*(?:\r\n|\r|\n)\s*/g, " ");
}

/** Same inline content, ignoring how it is written. */
export function sameInline(a: Node, b: Node): boolean {
  const left = inlineItems(a);
  const right = inlineItems(b);
  if (left.length !== right.length) return false;
  return left.every((item, i) => {
    const other = right[i] as InlineItem;
    if ("text" in item)
      return "text" in other && item.text === other.text && sameMarks(item.marks, other.marks);
    if ("html" in item)
      return (
        "html" in other &&
        oneLine(item.html) === oneLine(other.html) &&
        sameMarks(withoutCode(item.marks), withoutCode(other.marks))
      );
    return (
      "node" in other &&
      item.node.type === other.node.type &&
      sameAttrs(
        atomAttrs(item.node),
        atomAttrs(other.node),
        item.node.type.name === "image" ? IMAGE_MARKUP : MARKUP_ATTRS,
      ) &&
      sameMarks(writable(item.node), writable(other.node))
    );
  });
}

/**
 * TeX as a math block can hold it. Blank lines would end the block (display math ignores them)
 * and so would a line ending in `$$` (not valid TeX there): it gets a `%` comment after it.
 */
export function writableTex(tex: string): string {
  return tex
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => (line.trimEnd().endsWith("$$") ? `${line} %` : line))
    .join("\n");
}

/**
 * Raw HTML or a definition without the indentation of its lines: the browser ignores it in
 * HTML, and in a definition it only says where the definition goes on, which the container it
 * is written in changes.
 */
export function unindented(source: string): string {
  return source.replace(/^[ \t]+/gm, "");
}

/**
 * Raw HTML as the browser renders it: no indentation, no blank lines at the end (an HTML block
 * left open, such as a comment, takes the blank line after it).
 */
function renderedHtml(node: Node): string {
  return unindented(node.attrs.html).trimEnd();
}

/** Same content, ignoring block ids and how it is written (markup attributes, escapes, entities). */
export function sameContent(a: Node, b: Node): boolean {
  if (a.type !== b.type) return false;
  if (a.type.name === "math_block") return writableTex(a.attrs.tex) === writableTex(b.attrs.tex);
  if (a.type.name === "html_block") return renderedHtml(a) === renderedHtml(b);
  if (a.type.name === "source_block")
    return (
      a.attrs.kind === b.attrs.kind && unindented(a.attrs.source) === unindented(b.attrs.source)
    );
  if (!sameAttrs(a.attrs, b.attrs)) return false;
  if (a.inlineContent) return sameInline(a, b);
  if (a.isText) return a.text === b.text;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    if (!sameContent(a.child(i), b.child(i))) return false;
  }
  return true;
}

/** Identical except for block ids. */
export function equalIgnoringSids(a: Node, b: Node): boolean {
  if (a.type !== b.type || !PMMark.sameSet(a.marks, b.marks)) return false;
  for (const key of Object.keys(a.attrs)) {
    if (key !== "sid" && JSON.stringify(a.attrs[key]) !== JSON.stringify(b.attrs[key]))
      return false;
  }
  if (a.isText) return a.text === b.text;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    if (!equalIgnoringSids(a.child(i), b.child(i))) return false;
  }
  return true;
}
