import type { Attrs, Mark, Node } from "prosemirror-model";
import { inlineChildren } from "./expel.ts";
import { closedHtml } from "./html-block.ts";
import { tagged } from "./html-tags.ts";
import { lineFeeds } from "./lines.ts";

/**
 * Attributes that record how something was written rather than what it is. Two documents that
 * differ only in these (and in block ids and `literal` marks) render the same.
 */
const MARKUP_ATTRS = new Set([
  "sid",
  "markup",
  "inside",
  "marker",
  "delim",
  "fence",
  "style",
  "kind",
  "ref",
  "open",
  "close",
]);

/** Whether a list is tight shows only in the paragraphs of its items. */
const LIST_MARKUP = new Set([...MARKUP_ATTRS, "tight"]);

function showsTightness(list: Node): boolean {
  let shown = false;
  list.forEach((item) => {
    item.forEach((child) => {
      shown ||= child.type.name === "paragraph" && child.content.size > 0;
    });
  });
  return shown;
}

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
  const cell = parent.type.name === "table_cell" || parent.type.name === "table_header";
  trimEdge(items, 0, cell ? /^[ \t\v]+/ : /^[ \t]+/);
  trimEdge(items, items.length - 1, cell ? /[ \t\v]+$/ : /[ \t]+$/);
  return items;
}

/**
 * Drops unmarked whitespace at an edge of a block: markdown cannot hold it, so it is not content.
 * Other whitespace is written as a character reference, but a cell is trimmed of any, and
 * no reference writes a vertical tab.
 */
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
  if (node.type.name === "math_inline") return { ...node.attrs, tex: oneLineTex(node.attrs.tex) };
  return node.attrs;
}

/** Raw source on one line: each line break, with the whitespace around it, is a space. */
export function oneLine(source: string): string {
  return source.replace(/[ \t]*(?:\r\n|\r|\n)\s*/g, " ");
}

/** A `%` that no backslash escapes, and the comment it opens up to the end of the line. */
const TEX_COMMENT = /^((?:[^\\%]|\\.)*)%.*/;

/**
 * TeX on one line (see `oneLine`). A comment before a line break ends there, but would run on
 * over the line after it: it goes first.
 */
export function oneLineTex(tex: string): string {
  const lines = lineFeeds(tex).split("\n");
  const last = lines.pop() as string;
  return oneLine([...lines.map((line) => line.replace(TEX_COMMENT, "$1")), last].join("\n"));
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
  return lineFeeds(tex)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => (line.trimEnd().endsWith("$$") ? `${line} %` : line))
    .join("\n");
}

/** Lines without their indentation. */
export function unindented(source: string): string {
  return source.replace(/^[ \t]+/gm, "");
}

/** HTML whose text the browser shows with its spaces and line breaks. */
const PREFORMATTED = /<(?:pre|textarea|listing|xmp|plaintext)(?=[\s>/])/i;

/**
 * Raw HTML or a definition without the indentation that means nothing: before its first line,
 * which the container it is written in sets; in HTML, unless it holds preformatted text, as the
 * browser ignores it; in a link definition, which only goes on. In a footnote, past the four
 * columns that keep a line in it, four more make indented code (see `footnoteLine`).
 */
export function meaningfulSource(node: Node): string {
  const source = lineFeeds(node.attrs.html ?? node.attrs.source);
  if (node.type.name === "source_block" && node.attrs.kind === "footnote")
    return source.split("\n").map(footnoteLine).join("\n");
  const loose = node.type.name === "source_block" || !PREFORMATTED.test(source);
  return loose ? unindented(source) : source.replace(/^[ \t]+/, "");
}

/** A footnote's line `i` with only the indentation that makes code (see `meaningfulSource`). */
function footnoteLine(line: string, i: number): string {
  const indent = /^ */.exec(line)?.[0].length ?? 0;
  const extra = indent - 4;
  return (i > 0 && extra >= 4 ? " ".repeat(extra) : "") + line.slice(indent);
}

/**
 * Raw HTML as the browser renders it: without indentation that means nothing, no blank lines at
 * the end (an HTML block left open, such as a comment, takes the blank line after it), closed
 * or not.
 */
function renderedHtml(node: Node): string {
  return closedHtml(meaningfulSource(node)).trimEnd();
}

/** Same content, ignoring block ids and how it is written (markup attributes, escapes, entities). */
export function sameContent(a: Node, b: Node): boolean {
  if (a.type !== b.type) return false;
  if (a.type.name === "math_block") return writableTex(a.attrs.tex) === writableTex(b.attrs.tex);
  if (a.type.name === "html_block") return renderedHtml(a) === renderedHtml(b);
  if (a.type.name === "source_block")
    return a.attrs.kind === b.attrs.kind && meaningfulSource(a) === meaningfulSource(b);
  if (a.type.name === "mermaid")
    return sameAttrs(
      { ...a.attrs, code: lineFeeds(a.attrs.code) },
      { ...b.attrs, code: lineFeeds(b.attrs.code) },
    );
  if (!sameAttrs(a.attrs, b.attrs, a.type.spec.attrs?.tight ? LIST_MARKUP : MARKUP_ATTRS))
    return false;
  if (a.attrs.tight !== b.attrs.tight && showsTightness(a) && showsTightness(b)) return false;
  // Code shows every character as it is, whitespace and line breaks too.
  if (a.type.spec.code) return lineFeeds(a.textContent) === lineFeeds(b.textContent);
  if (a.inlineContent) return sameInline(a, b);
  if (a.isText) return a.text === b.text;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    if (!sameContent(a.child(i), b.child(i))) return false;
  }
  return true;
}

/** One run of inline content: text with its marks, merged where they are the same set, or an atom. */
type Run = { text: string; marks: readonly Mark[] } | { node: Node };

function runs(parent: Node): Run[] {
  const out: Run[] = [];
  parent.forEach((child) => {
    const last = out[out.length - 1];
    if (!child.isText) out.push({ node: child });
    else if (last && "text" in last && sameMarkSet(last.marks, child.marks))
      last.text += child.text;
    else out.push({ text: child.text as string, marks: child.marks });
  });
  return out;
}

function sameMarkSet(a: readonly Mark[], b: readonly Mark[]): boolean {
  return a.length === b.length && a.every((mark) => mark.isInSet(b));
}

/**
 * Identical, block ids included, but for the order of marks: two HTML tags around the same text
 * can nest either way (see `tagged`), and undoing the removal of one adds it back after the other.
 */
export function identical(a: Node, b: Node): boolean {
  if (a.eq(b)) return true;
  if (a.type !== b.type || !sameMarkSet(a.marks, b.marks)) return false;
  if (JSON.stringify(a.attrs) !== JSON.stringify(b.attrs)) return false;
  if (a.isText) return a.text === b.text;
  if (a.inlineContent) {
    const left = runs(a);
    const right = runs(b);
    return (
      left.length === right.length &&
      left.every((run, i) => {
        const other = right[i] as Run;
        if ("node" in run) return "node" in other && identical(run.node, other.node);
        return "text" in other && run.text === other.text && sameMarkSet(run.marks, other.marks);
      })
    );
  }
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    if (!identical(a.child(i), b.child(i))) return false;
  }
  return true;
}
