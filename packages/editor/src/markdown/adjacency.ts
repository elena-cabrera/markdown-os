/** Which blocks can be written right after which, and the lines that would turn into others. */
import type { Node } from "prosemirror-model";
import { writableStart } from "../schema.ts";
import { writableTex } from "./equal.ts";
import { runsOn } from "./html-block.ts";
import { md } from "./md.ts";
import { blankParagraph, writesNothing } from "./reading.ts";

export interface ChildOptions {
  /** Inside a tight list item: blocks that can follow a paragraph directly are not separated. */
  tight: boolean;
}

export const LIST_TYPES = new Set(["bullet_list", "ordered_list"]);
export const ALTERNATE_MARKER: Record<string, string> = {
  "-": "*",
  "*": "-",
  "+": "-",
  ".": ")",
  ")": ".",
};

/**
 * A list item that starts with an empty line cannot interrupt a paragraph. Its line holds its
 * first paragraph, a task box, or else the block after a blank first paragraph (not a rule).
 */
function startsWithText(list: Node): boolean {
  const item = list.firstChild;
  const first = item?.firstChild;
  if (!item || !first) return false;
  if (!blankParagraph(first) || item.attrs.checked != null) return true;
  const next = item.maybeChild(1);
  // A rule may be written under the marker instead (`- ---` would be one rule).
  return !!next && !writesNothing(next) && next.type.name !== "horizontal_rule";
}

/** Raw HTML whose first line ends a paragraph (CommonMark's HTML blocks of types 1 to 6). */
function interruptsParagraph(html: string): boolean {
  const line = (html.split("\n")[0] as string).replace(/^[ \t]+/, "");
  return md.parse(`p\n${line}`, {}).some((token) => token.type === "html_block");
}

export function canFollowParagraph(node: Node): boolean {
  switch (node.type.name) {
    case "blockquote":
    case "mermaid":
    case "math_block":
      return true;
    case "horizontal_rule":
      // `---` under a paragraph underlines it.
      return !/^ {0,3}-+[ \t]*$/.test(node.attrs.markup || "---");
    case "html_block":
      return interruptsParagraph(node.attrs.html);
    case "bullet_list":
      return startsWithText(node);
    case "ordered_list":
      return writableStart(node.attrs.start) === 1 && startsWithText(node);
    case "code_block":
      return node.attrs.fence !== null;
    case "heading":
      return node.attrs.style === "atx";
    default:
      return false;
  }
}

/** Whether `next` can start on the line after `prev` and still be a block of its own. */
export function canFollow(prev: Node, next: Node): boolean {
  switch (prev.type.name) {
    case "paragraph":
      // A table's delimiter row takes only the line above it as its header.
      return canFollowParagraph(next) || next.type.name === "table";
    case "blockquote":
      // A quote right under another one continues it. Any list ends a quote's lazy paragraph:
      // only one at that paragraph's own indentation is held to the rules of `canFollowParagraph`.
      return (
        next.type.name !== "blockquote" &&
        (LIST_TYPES.has(next.type.name) || canFollowParagraph(next))
      );
    case "heading":
    case "horizontal_rule":
    case "math_block":
    case "mermaid":
      return true;
    case "code_block":
      return prev.attrs.fence !== null;
    case "html_block":
      return runsOn(prev.attrs.html);
    case "source_block":
      // A definition ends where a paragraph would, and definitions follow each other; the line
      // under a footnote goes on in it unless it opens another footnote.
      return prev.attrs.kind === "linkdef"
        ? next.type.name === "source_block" || canFollowParagraph(next)
        : next.type.name === "source_block" && next.attrs.kind === "footnote";
    case "bullet_list":
    case "ordered_list":
      // Written with another marker (see `listMarker`), a list ends the one above, as does any
      // block that can end a paragraph but display math (its lines under the item's text would
      // be that text), and a paragraph unless the list ends in text it would go on.
      if (next.type.name === "paragraph") return !lazyHost(prev);
      return (
        LIST_TYPES.has(next.type.name) ||
        (next.type.name !== "math_block" && canFollowParagraph(next))
      );
    default:
      return false;
  }
}

/** Blocks that take in the lines under them as lazy text: a paragraph or what ends in one. */
function lazyHost(node: Node): boolean {
  switch (node.type.name) {
    case "paragraph":
      return node.content.size > 0;
    case "source_block":
      return node.attrs.kind === "footnote";
    case "blockquote": {
      const last = lastWritten(node);
      // An alert's `[!NOTE]` line, alone, is the text of a paragraph.
      return last ? endsLazy(last) : node.attrs.alert != null;
    }
    case "bullet_list":
    case "ordered_list": {
      const item = node.lastChild;
      if (!item) return false;
      const last = lastWritten(item);
      // A task box alone is the text of its line.
      return last ? endsLazy(last) : item.attrs.checked != null;
    }
    default:
      return false;
  }
}

/**
 * Whether a container whose last block is `node` takes in the lines under it. A definition
 * last in a quote or an item reads the line under it as a paragraph that goes on there.
 */
function endsLazy(node: Node): boolean {
  return lazyHost(node) || (node.type.name === "source_block" && node.attrs.kind === "linkdef");
}

/**
 * Whether the lazy text `node` ends in is inside a quote, or `node` is a quote: a bare `>` line
 * under it closes the quote, so that the block after it no longer goes on there.
 */
export function closesWithQuoteLine(node: Node): boolean {
  if (node.type.name === "blockquote") return true;
  if (!LIST_TYPES.has(node.type.name)) return false;
  const item = node.lastChild;
  const last = item && lastWritten(item);
  return !!last && closesWithQuoteLine(last);
}

/** The last child of `node` that markdown writes: what the lines under it follow. */
function lastWritten(node: Node): Node | null {
  for (let i = node.childCount - 1; i >= 0; i--) {
    const child = node.child(i);
    if (!writesNothing(child)) return child;
  }
  return null;
}

/**
 * The bare quote line that closes the quote the last line of `markdown` is in: that line's
 * prefix up to its last `>`, list markers as the spaces they take. Null when it is in no quote.
 */
export function quoteClosing(markdown: string): string | null {
  const last = markdown.slice(markdown.lastIndexOf("\n") + 1);
  const prefix = /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)))*/.exec(last)?.[0] ?? "";
  const end = prefix.lastIndexOf(">");
  if (end < 0) return null;
  return prefix
    .slice(0, end + 1)
    .replace(/[-+*]|\d{1,9}[.)]/g, (marker) => " ".repeat(marker.length));
}

/**
 * `node` written so that it ends a paragraph above it, where its own style cannot: code fenced,
 * a heading with hashes, a rule of stars. Any other block is itself.
 */
export function endingParagraph(node: Node): Node {
  const restyled = (attrs: Record<string, unknown>) =>
    node.type.create({ ...node.attrs, ...attrs }, node.content, node.marks);
  switch (node.type.name) {
    case "code_block":
      return node.attrs.fence === null ? restyled({ fence: "```" }) : node;
    case "heading":
      return node.attrs.style === "setext" ? restyled({ style: "atx" }) : node;
    case "horizontal_rule":
      return canFollowParagraph(node) ? node : restyled({ markup: "***" });
    default:
      return node;
  }
}

function isLinkDefinition(node: Node): boolean {
  return node.type.name === "source_block" && node.attrs.kind === "linkdef";
}

/**
 * Whether `next` can never come right under `prev`, however each is written: it would read as
 * part of `prev` (lazy text, a table row, more raw HTML, a quote going on). Lazy text in a quote
 * is not, as a bare `>` line can close the quote (see `closesWithQuoteLine`). What ends a
 * paragraph also ends a link definition.
 */
function cannotFollow(prev: Node, next: Node, boxed: boolean): boolean {
  const name = prev.type.name;
  if (name === "html_block") return !runsOn(prev.attrs.html);
  const lazy = boxed || (lazyHost(prev) && !closesWithQuoteLine(prev));
  const paragraphLike = lazy || isLinkDefinition(prev);
  const holdsLines = takesMathLines(prev);
  switch (next.type.name) {
    case "paragraph":
      return lazy || name === "table";
    case "source_block":
      return name === "table" || (isLinkDefinition(next) && lazy);
    case "html_block":
      return (paragraphLike || name === "table") && !interruptsParagraph(next.attrs.html);
    case "blockquote":
      return name === "blockquote";
    case "bullet_list":
    case "ordered_list":
      // Any list ends the lazy paragraph of a list item, which is indented more.
      return paragraphLike && !LIST_TYPES.has(name) && !canFollowParagraph(next);
    case "table":
      return holdsLines || name === "table";
    case "math_block":
      return holdsLines && oneLineMath(next) === null;
    default:
      return false;
  }
}

/** A list or a footnote: what keeps the lines of display math under it, less indented, as text. */
export function takesMathLines(node: Node): boolean {
  return (
    LIST_TYPES.has(node.type.name) ||
    (node.type.name === "source_block" && node.attrs.kind === "footnote")
  );
}

/** Display math as `$$tex$$`, the one way it can follow `takesMathLines` with no blank line, or null. */
export function oneLineMath(node: Node): string | null {
  const tex = writableTex(node.attrs.tex);
  return tex !== "" && !tex.includes("\n") && tex === tex.trim() ? `$$${tex}$$` : null;
}

/**
 * Whether markdown can write the items of a list, as `written` (`reading.ts`) gives them, as a
 * tight list: with no blank line between any two of their blocks. A blank first paragraph
 * without a task box is not written, so what comes after it opens the item.
 */
export function writableTight(items: readonly Node[]): boolean {
  return items.every((item) => {
    for (let i = 1; i < item.childCount; i++) {
      const prev = item.child(i - 1);
      const blankLine = i === 1 && prev.content.size === 0;
      // A task box on that line is paragraph text.
      const boxed = blankLine && item.attrs.checked != null;
      if ((boxed || !blankLine) && cannotFollow(prev, item.child(i), boxed)) return false;
    }
    return true;
  });
}

/** Whether a list written as `items` is loose: blank lines between items, or between blocks of one. */
export function writableLoose(items: readonly Node[]): boolean {
  return items.length > 1 || items.some((item) => item.childCount > 1);
}

export function needsBlankLine(prev: Node, next: Node, options: ChildOptions): boolean {
  return !options.tight || !canFollow(prev, next);
}

export function ownMarker(list: Node): string {
  return list.type.name === "bullet_list" ? list.attrs.marker : list.attrs.delim;
}

/** `- ---` or `* * *`: a line that a marker and its content turn into a thematic break. */
export function thematicBreak(line: string): boolean {
  return /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line);
}

/** Columns `text` takes when it starts at column `start`. */
export function columns(text: string, start: number): number {
  let col = start;
  for (const ch of text) col += ch === "\t" ? 4 - (col % 4) : 1;
  return col - start;
}

const ITEM_LINE = /^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]*)(.*)$/;

/**
 * Column at which the content of the last item of a list written as `text` starts: lines
 * indented less than the item's content are not inside it, and those with a marker start the
 * next item. A line is reached by the item when it is indented at least this far.
 */
export function lastItemColumn(text: string): number {
  let column = Number.POSITIVE_INFINITY;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const found = ITEM_LINE.exec(line);
    if (!found || line.trim() === "") continue;
    const [, lead, marker, gap, rest] = found as unknown as string[];
    const markerEnd = columns(`${lead}${marker}`, 0);
    if (columns(lead as string, 0) >= Math.min(column, 4)) continue;
    const spaces = columns(gap as string, markerEnd);
    column = markerEnd + (rest === "" || spaces > 4 || spaces === 0 ? 1 : spaces);
  }
  return column;
}
