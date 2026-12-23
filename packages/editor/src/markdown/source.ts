import type { Env } from "markdown-it";
import type { Node } from "prosemirror-model";
import type { LineIndex } from "./lines.ts";

/**
 * Where each parsed block came from. The serializer re-emits a block's original lines while the
 * block is structurally equal to the node it was parsed as, and asks containers for their
 * original prefixes (`> `, list markers, indentation) when it has to rebuild around it.
 */
export interface BlockRecord {
  /** The node as parsed. A node in the document is untouched while it equals this. */
  node: Node;
  /** Enclosing container, null at the top level. */
  readonly parent: BlockRecord | null;
  /** Previous sibling in the source, null for the first child. */
  readonly prev: BlockRecord | null;
  /** First line, absolute. */
  readonly start: number;
  /** Line after the last one, absolute. */
  end: number;
  /** Child records of a container, in source order. */
  readonly children: BlockRecord[];
  /** Container prefix of each line, computed on first use. */
  splits?: Map<number, LineSplit>;
}

/** A line cut after some columns: what was taken and what is left. */
interface Cut {
  prefix: string;
  rest: string;
  /** Column (tabs expanded) at which `rest` starts. */
  col: number;
}

/**
 * A line as seen from inside a container: its own prefix and the content after it. Columns
 * are counted as markdown-it counts them for tab stops: inside a quote, from the content of
 * the quote around it (`base`, 0 outside any), not from the start of the line.
 */
export interface LineSplit extends Cut {
  /** Column at which the content of the innermost quote around `rest` starts. */
  base: number;
}

/**
 * The environment markdown-it fills while parsing, with the footnote labels and, for each link
 * destination and title defined by exactly one label, that label as written (see `definitions`).
 */
export type ParseEnv = Env & { footnotes?: Set<string>; labels?: Map<string, string> };

export interface SourceMap {
  readonly lines: LineIndex;
  readonly records: Map<number, BlockRecord>;
  /** Top-level records in source order. */
  readonly top: BlockRecord[];
  /** The frontmatter as parsed (also the doc attribute) and the line after its closing `---`. */
  readonly frontmatter: { value: string; end: number } | null;
  /** Link reference definitions and footnote labels of the document. */
  readonly env: ParseEnv;
}

function takeColumns(text: string, col: number, cols: number): Cut {
  let i = 0;
  let at = col;
  while (i < text.length && at - col < cols) {
    const ch = text.charCodeAt(i);
    if (ch === 32) {
      i++;
      at++;
    } else if (ch === 9) {
      const width = 4 - (at % 4);
      const missing = cols - (at - col);
      if (width > missing) {
        // Only part of the tab is indentation; the rest stays as spaces of content.
        return {
          prefix: text.slice(0, i + 1),
          rest: " ".repeat(width - missing) + text.slice(i + 1),
          col: at + missing,
        };
      }
      i++;
      at += width;
    } else break;
  }
  return { prefix: text.slice(0, i), rest: text.slice(i), col: at };
}

function leadingColumns(text: string, col: number): number {
  let at = col;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 32) at++;
    else if (ch === 9) at += 4 - (at % 4);
    else break;
  }
  return at - col;
}

const LIST_MARK = /^(?:[-+*]|\d{1,9}[.)])/;
const TASK_BOX = /^\[[ xX]\](?:[ \t]+|$)/;

/**
 * The block marker matching `pattern` after less than four columns of indentation (spaces or
 * tabs, which count to the next tab stop), and the column after it. `known`: the parser found
 * a marker there, so the indentation is not checked; tabs in nested quotes reach other stops
 * than these columns say.
 */
function blockMark(
  outer: LineSplit,
  pattern: RegExp,
  known = false,
): { mark: string; col: number } | null {
  const indent = leadingColumns(outer.rest, outer.col);
  if (indent >= 4 && !known) return null;
  const spaces = /^[ \t]*/.exec(outer.rest)?.[0].length ?? 0;
  const found = pattern.exec(outer.rest.slice(spaces));
  if (!found) return null;
  return {
    mark: outer.rest.slice(0, spaces + found[0].length),
    col: outer.col + indent + found[0].length,
  };
}

/**
 * A quote's prefix. markdown-it counts the columns of a quote's content from the content of
 * the quote around it, so inside nested quotes a tab reaches other stops than it seems to.
 */
function splitQuote(outer: LineSplit): LineSplit {
  const quote = blockMark(outer, /^>/);
  if (!quote) return { ...outer, prefix: "" };
  const space = takeColumns(outer.rest.slice(quote.mark.length), quote.col, 1);
  const col = space.col - outer.base;
  return {
    prefix: quote.mark + space.prefix,
    rest: indentAsCounted(space.rest, col, outer.base),
    col,
    base: col,
  };
}

/**
 * The indentation that opens a quote's content, as spaces where it holds a tab: markdown-it
 * counts its tab stops from the quote around (`shift` columns off), the rest of the content
 * from the quote itself.
 */
function indentAsCounted(text: string, col: number, shift: number): string {
  const indent = /^[ \t]*/.exec(text)?.[0] ?? "";
  if (shift % 4 === 0 || !indent.includes("\t")) return text;
  return " ".repeat(leadingColumns(indent, col + shift)) + text.slice(indent.length);
}

/** Columns from the start of `container`'s parent content to where `split` starts. */
function parentColumns(container: BlockRecord, split: LineSplit, outer: LineSplit): number {
  return split.col + (container.node.type.name === "blockquote" ? outer.base : 0) - outer.col;
}

function splitMarkerLine(outer: LineSplit): Cut | null {
  const marker = blockMark(outer, LIST_MARK, true);
  if (!marker) return null;
  const after = outer.rest.slice(marker.mark.length);
  if (after.trim() === "") return { prefix: outer.rest, rest: "", col: marker.col + 1 };
  const spaces = leadingColumns(after, marker.col);
  const taken = takeColumns(after, marker.col, spaces > 4 ? 1 : spaces);
  return { prefix: marker.mark + taken.prefix, rest: taken.rest, col: taken.col };
}

/** The record among `records` (in source order) whose lines include `line`. */
function recordAt(records: BlockRecord[], line: number): BlockRecord | undefined {
  let low = 0;
  let high = records.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const record = records[mid] as BlockRecord;
    if (line < record.start) high = mid - 1;
    else if (line >= record.end) low = mid + 1;
    else return record;
  }
  return undefined;
}

function splitList(source: SourceMap, list: BlockRecord, line: number, outer: LineSplit): Cut {
  const item = recordAt(list.children, line);
  if (item && line === item.start) {
    const marker = splitMarkerLine(outer);
    if (marker) return marker;
  }
  if (outer.rest.trim() === "" || !item) return { prefix: outer.rest, rest: "", col: outer.col };
  // Should an item's first line not hold a marker, it has no prefix rather than asking for its
  // own first line again, forever.
  if (line === item.start) return { prefix: "", rest: outer.rest, col: outer.col };
  const first = splitLine(source, list, item.start);
  const firstOuter = lineAt(source, list.parent, item.start);
  return takeColumns(outer.rest, outer.col, first.col - firstOuter.col);
}

function splitItem(item: BlockRecord, line: number, outer: LineSplit): Cut {
  if (line === item.start && item.node.attrs.checked !== null) {
    const box = TASK_BOX.exec(outer.rest);
    if (box)
      return {
        prefix: box[0],
        rest: outer.rest.slice(box[0].length),
        col: outer.col + box[0].length,
      };
  }
  return { prefix: "", rest: outer.rest, col: outer.col };
}

/** `line` split into the prefix owned by `container` and the content inside it. */
export function splitLine(source: SourceMap, container: BlockRecord, line: number): LineSplit {
  let splits = container.splits;
  if (!splits) {
    splits = new Map();
    container.splits = splits;
  }
  let split = splits.get(line);
  if (split) return split;
  const outer = lineAt(source, container.parent, line);
  switch (container.node.type.name) {
    case "blockquote":
      split = splitQuote(outer);
      break;
    case "bullet_list":
    case "ordered_list":
      split = { ...splitList(source, container, line, outer), base: outer.base };
      break;
    case "list_item":
      split = { ...splitItem(container, line, outer), base: outer.base };
      break;
    default:
      split = { ...outer, prefix: "" };
  }
  splits.set(line, split);
  return split;
}

/** Content of `line` inside `level` (all container prefixes up to it removed). */
export function lineAt(source: SourceMap, level: BlockRecord | null, line: number): LineSplit {
  if (!level) return { prefix: "", rest: source.lines.content(line), col: 0, base: 0 };
  return splitLine(source, level, line);
}

/** Lines `[from, to)` as seen inside `level`, each with its original line ending. */
export function linesAt(
  source: SourceMap,
  level: BlockRecord | null,
  from: number,
  to: number,
): string {
  if (!level) return source.lines.slice(from, to);
  let text = "";
  for (let line = from; line < to; line++) {
    text += splitLine(source, level, line).rest + source.lines.eolOf(line);
  }
  return text;
}

/** `text` with its tabs as the spaces they stood for, starting at column `start`. */
export function expandTabs(text: string, start: number): string {
  let col = start;
  let out = "";
  for (const ch of text) {
    const width = ch === "\t" ? 4 - (col % 4) : 1;
    out += ch === "\t" ? " ".repeat(width) : ch;
    col += width;
  }
  return out;
}

/** A prefix written in spaces, cut at the column where what follows it starts. */
function spaced(prefix: string, from: number, to: number): string {
  return expandTabs(prefix, from).slice(0, to - from);
}

const FENCE_LIKE = /^(`{3,}|~{3,})[ \t]*$/;

/**
 * Columns of leading whitespace that `block` reads as indentation on `line` (as opposed to text
 * it keeps, like the tabs of a line of fenced code). `split` is the line inside its container.
 */
function indentation(
  source: SourceMap,
  block: BlockRecord,
  line: number,
  split: LineSplit,
): number {
  const leading = leadingColumns(split.rest, split.col);
  const node = block.node;
  switch (node.type.name) {
    case "html_block":
    case "math_block":
      return 0;
    case "code_block":
    case "mermaid": {
      if (node.attrs.fence === null) return Math.min(leading, 4);
      if (line === block.start || (leading < 4 && FENCE_LIKE.test(split.rest.trim())))
        return leading;
      const open = lineAt(source, block.parent, block.start);
      return Math.min(leading, leadingColumns(open.rest, open.col));
    }
    default:
      return leading;
  }
}

/**
 * `line` as seen inside `level`, for writing at another column: tabs that make up indentation
 * or container markup are written as the spaces they stood for, since the same tab elsewhere
 * would stand for another number of columns.
 */
function movedLine(source: SourceMap, level: BlockRecord | null, line: number): string {
  const outer = lineAt(source, level, line);
  if (!outer.rest.includes("\t") || outer.rest.trim() === "") return outer.rest;
  let text = "";
  let inner = outer;
  let block = recordAt(level ? level.children : source.top, line);
  while (block && !block.node.isTextblock && !block.node.isAtom) {
    const split = splitLine(source, block, line);
    text += spaced(split.prefix, inner.col, inner.col + parentColumns(block, split, inner));
    inner = split;
    block = recordAt(block.children, line);
  }
  const own = takeColumns(
    inner.rest,
    inner.col,
    block ? indentation(source, block, line, inner) : leadingColumns(inner.rest, inner.col),
  );
  return text + spaced(own.prefix, inner.col, own.col) + own.rest;
}

/** Lines `[from, to)` inside `level`, each with its line ending, for writing at another column. */
export function movedLinesAt(
  source: SourceMap,
  level: BlockRecord | null,
  from: number,
  to: number,
): string {
  let text = "";
  for (let line = from; line < to; line++) {
    text += movedLine(source, level, line) + source.lines.eolOf(line);
  }
  return text;
}

/**
 * The prefix `container` owns on `line`, written so that new text after it starts at the same
 * column as the original content: a tab only partly used by the prefix (the rest of it is
 * content) becomes the spaces it used.
 */
export function prefixAt(source: SourceMap, container: BlockRecord, line: number): string {
  const split = splitLine(source, container, line);
  if (!split.prefix.endsWith("\t")) return split.prefix;
  const outer = lineAt(source, container.parent, line);
  const spaces = expandTabs(split.prefix, outer.col);
  const width = parentColumns(container, split, outer);
  return spaces.length === width ? split.prefix : spaces.slice(0, width);
}
