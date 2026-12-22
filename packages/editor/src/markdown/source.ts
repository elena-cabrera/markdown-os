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

/** A line as seen from inside a container: its own prefix and the content after it. */
export interface LineSplit {
  prefix: string;
  rest: string;
  /** Column (tabs expanded) at which `rest` starts. */
  col: number;
}

export type ParseEnv = Env & { footnotes?: Set<string> };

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

function takeColumns(text: string, col: number, cols: number): LineSplit {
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

const QUOTE_MARK = /^ {0,3}>/;
const LIST_MARK = /^ {0,3}(?:[-+*]|\d{1,9}[.)])/;
const TASK_BOX = /^\[[ xX]\](?:[ \t]+|$)/;

function splitQuote(outer: LineSplit): LineSplit {
  const mark = QUOTE_MARK.exec(outer.rest);
  if (!mark) return { prefix: "", rest: outer.rest, col: outer.col };
  const width = mark[0].length;
  const space = takeColumns(outer.rest.slice(width), outer.col + width, 1);
  return { prefix: mark[0] + space.prefix, rest: space.rest, col: space.col };
}

function splitMarkerLine(outer: LineSplit): LineSplit | null {
  const mark = LIST_MARK.exec(outer.rest);
  if (!mark) return null;
  const width = mark[0].length;
  const after = outer.rest.slice(width);
  const afterCol = outer.col + width;
  if (after.trim() === "") return { prefix: outer.rest, rest: "", col: afterCol + 1 };
  const spaces = leadingColumns(after, afterCol);
  const taken = takeColumns(after, afterCol, spaces > 4 ? 1 : spaces);
  return { prefix: mark[0] + taken.prefix, rest: taken.rest, col: taken.col };
}

function itemAt(list: BlockRecord, line: number): BlockRecord | undefined {
  let low = 0;
  let high = list.children.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const item = list.children[mid] as BlockRecord;
    if (line < item.start) high = mid - 1;
    else if (line >= item.end) low = mid + 1;
    else return item;
  }
  return undefined;
}

function splitList(
  source: SourceMap,
  list: BlockRecord,
  line: number,
  outer: LineSplit,
): LineSplit {
  const item = itemAt(list, line);
  if (item && line === item.start) {
    const marker = splitMarkerLine(outer);
    if (marker) return marker;
  }
  if (outer.rest.trim() === "" || !item) return { prefix: outer.rest, rest: "", col: outer.col };
  // An item's first line that does not read as a marker line seen from here has no prefix.
  if (line === item.start) return { prefix: "", rest: outer.rest, col: outer.col };
  const first = splitLine(source, list, item.start);
  const firstOuter = lineAt(source, list.parent, item.start);
  return takeColumns(outer.rest, outer.col, first.col - firstOuter.col);
}

function splitItem(item: BlockRecord, line: number, outer: LineSplit): LineSplit {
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
      split = splitList(source, container, line, outer);
      break;
    case "list_item":
      split = splitItem(container, line, outer);
      break;
    default:
      split = { prefix: "", rest: outer.rest, col: outer.col };
  }
  splits.set(line, split);
  return split;
}

/** Content of `line` inside `level` (all container prefixes up to it removed). */
export function lineAt(source: SourceMap, level: BlockRecord | null, line: number): LineSplit {
  if (!level) return { prefix: "", rest: source.lines.content(line), col: 0 };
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
