import type { Node } from "prosemirror-model";
import { inlineChildren } from "./expel.ts";
import { leafMarkdown, missingFence, parsesAs } from "./leaf.ts";
import { LineIndex, splitLines, stripFinalEol } from "./lines.ts";
import { md } from "./md.ts";
import { findFrontmatter, parseMarkdown } from "./parse.ts";
import {
  type BlockRecord,
  lineAt,
  linesAt,
  type ParseEnv,
  type SourceMap,
  splitLine,
} from "./source.ts";
import { delimiterMarkdown, rowMarkdown } from "./table.ts";

/**
 * Output is built from chunks that stay references to original lines for as long as possible,
 * so untouched content is copied, never re-rendered.
 *
 * - `lines`: original lines `[from, to)` as seen inside `level` (the container they belong to).
 * - `text`: new text. When `line` is set, it is a single line standing for original line `line`
 *   inside `level`, so containers can still give it its original prefix.
 */
type LinesChunk = { kind: "lines"; level: BlockRecord | null; from: number; to: number };
type Chunk = LinesChunk | { kind: "text"; text: string; level: BlockRecord | null; line: number };

interface ChildOptions {
  /** Inside a tight list item: blocks that can follow a paragraph directly are not separated. */
  tight: boolean;
}

const LIST_TYPES = new Set(["bullet_list", "ordered_list"]);
const ALTERNATE_MARKER: Record<string, string> = {
  "-": "*",
  "*": "-",
  "+": "-",
  ".": ")",
  ")": ".",
};

/** A paragraph that writes nothing: only breaks and spaces, which markdown drops. */
function blankParagraph(node: Node): boolean {
  return inlineChildren(node).every(
    (child) =>
      child.type.name === "soft_break" ||
      (child.isText && !child.marks.length && (child.text as string).trim() === ""),
  );
}

/** A list item that starts with an empty line cannot interrupt a paragraph. */
function startsWithText(list: Node): boolean {
  const first = list.firstChild?.firstChild;
  return !!first && !blankParagraph(first);
}

function canFollowParagraph(node: Node): boolean {
  switch (node.type.name) {
    case "blockquote":
    case "mermaid":
      return true;
    case "bullet_list":
      return startsWithText(node);
    case "ordered_list":
      return node.attrs.start === 1 && startsWithText(node);
    case "code_block":
      return node.attrs.fence !== null;
    case "heading":
      return node.attrs.style === "atx";
    default:
      return false;
  }
}

/** Whether `next` can start on the line after `prev` and still be a block of its own. */
function canFollow(prev: Node, next: Node): boolean {
  switch (prev.type.name) {
    case "paragraph":
      return canFollowParagraph(next);
    case "blockquote":
      // A quote right under another one continues it.
      return next.type.name !== "blockquote" && canFollowParagraph(next);
    case "heading":
    case "horizontal_rule":
    case "math_block":
    case "mermaid":
      return true;
    case "code_block":
      return prev.attrs.fence !== null;
    case "bullet_list":
    case "ordered_list":
      // Written with another marker (see `listMarker`), a list ends the one above.
      return LIST_TYPES.has(next.type.name) && canFollowParagraph(next);
    default:
      return false;
  }
}

function needsBlankLine(prev: Node, next: Node, options: ChildOptions): boolean {
  return !options.tight || !canFollow(prev, next);
}

function ownMarker(list: Node): string {
  return list.type.name === "bullet_list" ? list.attrs.marker : list.attrs.delim;
}

/** Link reference definitions and footnote labels of `doc`. */
function definitions(doc: Node): ParseEnv {
  const sources: string[] = [];
  const collect = (parent: Node): void => {
    parent.forEach((child) => {
      if (child.type.name === "source_block") sources.push(child.attrs.source);
      else if (!child.isTextblock && !child.isAtom) collect(child);
    });
  };
  collect(doc);
  const env: ParseEnv = {};
  if (sources.length) md.parse(sources.join("\n\n"), env);
  return env;
}

/** Reference and footnote labels defined differently (or only) in one of two environments. */
function changedLabels(before: ParseEnv, after: ParseEnv): Set<string> {
  const labels = new Set<string>();
  const a = before.references ?? {};
  const b = after.references ?? {};
  for (const label of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[label]?.href !== b[label]?.href || a[label]?.title !== b[label]?.title) labels.add(label);
  }
  const notesBefore = before.footnotes ?? new Set<string>();
  const notesAfter = after.footnotes ?? new Set<string>();
  for (const label of notesBefore) if (!notesAfter.has(label)) labels.add(`^${label}`);
  for (const label of notesAfter) if (!notesBefore.has(label)) labels.add(`^${label}`);
  return labels;
}

/**
 * Whether `node` has text whose meaning depends on one of `labels`: a reference link, image or
 * footnote using it, or brackets around it that a new definition turns into a link.
 */
function usesLabel(node: Node, labels: Set<string>): boolean {
  const normalize = (label: string) => md.utils.normalizeReference(label);
  const refers = (inline: Node): boolean => {
    if (inline.type.name === "footnote_ref") return labels.has(`^${inline.attrs.label}`);
    if (inline.attrs.kind === "ref") return labels.has(normalize(inline.attrs.ref ?? ""));
    const link = inline.marks.find((mark) => mark.attrs.kind === "ref");
    return !!link && labels.has(normalize(link.attrs.ref ?? inline.textContent));
  };
  const textblock = (block: Node): boolean => {
    const text = normalize(block.textContent);
    return (
      [...labels].some((label) => text.includes(label.replace(/^\^/, ""))) ||
      block.content.content.some(refers)
    );
  };
  if (node.isTextblock) return textblock(node);
  let found = false;
  node.descendants((child) => {
    if (child.isTextblock && !found) found = textblock(child);
    return !found && !child.isTextblock;
  });
  return found;
}

/** `- ---` or `* * *`: a line that a marker and its content turn into a thematic break. */
function thematicBreak(line: string): boolean {
  return /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line);
}

/** Columns `text` takes when it starts at column `start`. */
function columns(text: string, start: number): number {
  let col = start;
  for (const ch of text) col += ch === "\t" ? 4 - (col % 4) : 1;
  return col - start;
}

/** `text` with its tabs as the spaces they stood for, starting at column `start`. */
function expandTabs(text: string, start: number): string {
  let col = start;
  let out = "";
  for (const ch of text) {
    const width = ch === "\t" ? 4 - (col % 4) : 1;
    out += ch === "\t" ? " ".repeat(width) : ch;
    col += width;
  }
  return out;
}

function firstLineOrigin(chunk: Chunk | undefined): number {
  if (!chunk) return -1;
  return chunk.kind === "lines" ? chunk.from : chunk.line;
}

class Writer {
  private readonly eol: string;
  private readonly cache = new WeakMap<Node, boolean>();

  private readonly source: SourceMap;
  /**
   * Splits and copies give several blocks the same id, but only one of them can stand for the
   * original lines: an unchanged one if there is one, else the first. The others are new.
   */
  private readonly owners = new Map<number, Node>();
  /** Records written as their original lines, so nothing inside them can be used again. */
  private readonly whole = new Set<BlockRecord>();
  private readonly claimed = new Set<number>();
  private doc: Node | null = null;
  /** Labels the edit defined, removed or redefined: text using them must be written again. */
  private staleLabels = new Set<string>();
  private live: SourceMap | null = null;

  constructor(source: SourceMap) {
    this.source = source;
    this.eol = source.lines.eol;
  }

  /**
   * The source as rewritten blocks must see it: with the link and footnote definitions the
   * document has now, not those it was parsed with.
   */
  private current(): SourceMap {
    if (!this.live) this.live = { ...this.source, env: definitions(this.doc as Node) };
    return this.live;
  }

  private lookup(node: Node): BlockRecord | null {
    const sid = node.attrs.sid as number | null | undefined;
    const record = sid == null ? undefined : this.source.records.get(sid);
    return record && record.node.type === node.type ? record : null;
  }

  private assignOwners(parent: Node): void {
    parent.forEach((child) => {
      const record = this.lookup(child);
      const sid = child.attrs.sid as number;
      if (record && this.unchanged(child, record)) {
        this.owners.set(sid, child);
        this.whole.add(record);
        return;
      }
      if (record && !this.owners.has(sid)) this.owners.set(sid, child);
      if (!child.isTextblock && !child.isAtom) this.assignOwners(child);
    });
  }

  /** The record this occurrence of `node` stands for, if it is the one that may use it. */
  private claim(node: Node): BlockRecord | null {
    const record = this.lookup(node);
    if (!record) return null;
    const sid = node.attrs.sid as number;
    const owner = this.owners.get(sid);
    if ((owner && owner !== node) || this.claimed.has(sid)) return null;
    for (let outer = record.parent; outer; outer = outer.parent) {
      if (this.whole.has(outer)) return null;
    }
    this.claimed.add(sid);
    return record;
  }

  private unchanged(node: Node, record: BlockRecord): boolean {
    let same = this.cache.get(node);
    if (same === undefined) {
      same =
        (node === record.node || node.eq(record.node)) &&
        // Its bytes would now refer to a definition that changed.
        !(this.staleLabels.size && usesLabel(node, this.staleLabels));
      this.cache.set(node, same);
    }
    return same;
  }

  /** New lines: `markdown` with the document's line ending after every line. */
  private newLines(markdown: string): string {
    return `${markdown.split("\n").join(this.eol)}${this.eol}`;
  }

  /** Text already ending in line endings, standing for no original line. */
  private raw(text: string): Chunk {
    return { kind: "text", text, level: null, line: -1 };
  }

  private text(markdown: string): Chunk {
    return { kind: "text", text: this.newLines(markdown), level: null, line: -1 };
  }

  /** Text of a chunk as seen inside its own level. */
  private materialize(chunk: Chunk): string {
    return chunk.kind === "text"
      ? chunk.text
      : linesAt(this.source, chunk.level, chunk.from, chunk.to);
  }

  /** Splits off the first line of a chunk list. */
  private splitFirst(chunks: Chunk[]): [Chunk, Chunk[]] {
    const [first, ...rest] = chunks as [Chunk, ...Chunk[]];
    if (first.kind === "lines") {
      const head: Chunk = { ...first, to: first.from + 1 };
      return [
        head,
        first.to > first.from + 1 ? [{ ...first, from: first.from + 1 }, ...rest] : rest,
      ];
    }
    const lines = splitLines(first.text);
    if (lines.length <= 1) return [first, rest];
    const head: Chunk = {
      kind: "text",
      text: lines[0] as string,
      level: first.level,
      line: first.line,
    };
    const tail: Chunk = { kind: "text", text: lines.slice(1).join(""), level: null, line: -1 };
    return [head, [tail, ...rest]];
  }

  /**
   * Moves chunks from inside `container` to its parent's level. Chunks that were already inside
   * this container keep their original prefixes; anything else gets `prefix(lineText, index)`.
   */
  private lift(
    chunks: Chunk[],
    container: BlockRecord | null,
    prefix: (line: string, index: number) => string,
  ): Chunk[] {
    const out: Chunk[] = [];
    let index = 0;
    for (const chunk of chunks) {
      if (container && chunk.level === container) {
        if (chunk.kind === "lines") {
          out.push({ ...chunk, level: container.parent });
          index += chunk.to - chunk.from;
          continue;
        }
        if (chunk.line >= 0) {
          const text = splitLine(this.source, container, chunk.line).prefix + chunk.text;
          out.push({ kind: "text", text, level: container.parent, line: chunk.line });
          index++;
          continue;
        }
      }
      let text = "";
      for (const line of splitLines(this.materialize(chunk))) text += prefix(line, index++) + line;
      out.push({ kind: "text", text, level: null, line: -1 });
    }
    return out;
  }

  /** Lines of a container that are not children: leading lines and trailing lines. */
  private edges(record: BlockRecord): { lead: LinesChunk | null; trail: LinesChunk | null } {
    const first = record.children[0];
    const last = record.children[record.children.length - 1];
    let leadEnd = first ? first.start : record.end;
    // An empty container's lines can end with blank lines that are not inside it.
    while (!first && leadEnd > record.start && this.source.lines.content(leadEnd - 1).trim() === "")
      leadEnd--;
    const trailStart = last ? last.end : leadEnd;
    return {
      lead:
        leadEnd > record.start
          ? { kind: "lines", level: record, from: record.start, to: leadEnd }
          : null,
      trail:
        record.end > trailStart
          ? { kind: "lines", level: record, from: trailStart, to: record.end }
          : null,
    };
  }

  /** Chunks for the children of a container, inside its level, with gaps between them. */
  private children(
    node: Node,
    record: BlockRecord | null,
    inPlace: boolean,
    options: ChildOptions,
  ): Chunk[] {
    const out: Chunk[] = [];
    let prev: Node | null = null;
    let prevRecord: BlockRecord | null = null;
    let prevMarker: string | null = null;
    let prevChanged = false;
    node.forEach((child) => {
      const childRecord = this.claim(child);
      const gapStart = prevRecord?.end ?? 0;
      const adjacent = !!(
        inPlace &&
        childRecord &&
        prevRecord &&
        childRecord.prev === prevRecord &&
        childRecord.parent === record
      );
      const changed = !(childRecord && this.unchanged(child, childRecord));
      // Two lists that were apart in the source (blank lines after an empty item) still are.
      const apart = adjacent && !changed && !prevChanged;
      const marker = LIST_TYPES.has(child.type.name)
        ? apart
          ? ownMarker(child)
          : this.listMarker(child, prev, prevMarker)
        : null;
      let chunks = this.block(child, childRecord, record, adjacent ? null : prev, marker);
      if (!chunks.length) return;
      if (prev) {
        const fence = prevRecord && !prevChanged ? missingFence(prevRecord, this.source) : null;
        if (fence) out.push(this.raw(fence + this.eol));
        if (adjacent && childRecord && childRecord.start > gapStart) {
          out.push({ kind: "lines", level: record, from: gapStart, to: childRecord.start });
        } else if (
          adjacent
            ? (changed || prevChanged) &&
              !canFollow(prev, child) &&
              // A block that ran to the end of its container can end with the blank line.
              this.source.lines.content(gapStart - 1).trim() !== ""
            : needsBlankLine(prev, child, options)
        ) {
          out.push(this.raw(this.eol));
        }
        if (!adjacent && LIST_TYPES.has(prev.type.name)) chunks = this.dedent(chunks);
      }
      out.push(...chunks);
      prev = child;
      prevRecord = childRecord;
      prevMarker = marker;
      prevChanged = changed;
    });
    return out;
  }

  /**
   * A block's own indentation means nothing where it was, but right after a list it would put
   * the block inside the list: its lines lose the first line's leading spaces.
   */
  private dedent(chunks: Chunk[]): Chunk[] {
    const lines = splitLines(chunks.map((chunk) => this.materialize(chunk)).join(""));
    const width = /^ */.exec(lines[0] ?? "")?.[0].length ?? 0;
    if (width === 0) return chunks;
    const indent = new RegExp(`^ {0,${width}}`);
    return [this.raw(lines.map((line) => line.replace(indent, "")).join(""))];
  }

  /**
   * Chunks for a block, at the level of the container it was parsed in. `prev` is the block
   * before it when the two were not neighbours in the source, so their markup may clash;
   * `marker` is the one a list must be written with.
   */
  /**
   * Whether a block's original lines still say the same in `container`. A paragraph moved out
   * of a list or quote can have lazy lines (`$$`, `=`, a table row) that open a block there.
   */
  private readsTheSame(node: Node, record: BlockRecord, container: BlockRecord | null): boolean {
    if (record.parent === container || node.type.name !== "paragraph") return true;
    const text = linesAt(this.source, record.parent, record.start, record.end);
    return parsesAs(text, node, this.current());
  }

  private block(
    node: Node,
    record: BlockRecord | null,
    container: BlockRecord | null,
    prev: Node | null,
    marker: string | null,
  ): Chunk[] {
    const isList = marker !== null;
    // An indented code block right after a list or another indented code block would join it.
    const indentedJoins =
      !!prev &&
      (LIST_TYPES.has(prev.type.name) ||
        (prev.type.name === "code_block" && prev.attrs.fence === null));
    const keepsMarkup = isList
      ? marker === ownMarker(node)
      : !(indentedJoins && node.attrs.fence === null);
    if (record && this.unchanged(node, record)) {
      if (keepsMarkup && this.readsTheSame(node, record, container))
        return [{ kind: "lines", level: record.parent, from: record.start, to: record.end }];
      this.whole.delete(record);
    }
    switch (node.type.name) {
      case "blockquote":
        return this.blockquote(node, record);
      case "bullet_list":
      case "ordered_list":
        return this.list(node, record, marker ?? ownMarker(node));
      case "table":
        return this.table(node, record);
      default: {
        const markdown = leafMarkdown(node, record, this.current(), { indentedJoins });
        return markdown ? this.leafLines(markdown, record) : [];
      }
    }
  }

  /**
   * A rewritten leaf, one chunk per line. Line `i` stands for the block's original line `i` when
   * both are blank or both are not, so containers give it that line's own prefix (`>>`, a lazy
   * continuation, a tab after a list marker).
   */
  private leafLines(markdown: string, record: BlockRecord | null): Chunk[] {
    if (!record) return [this.text(markdown)];
    return markdown.split("\n").map((text, i) => {
      const line = record.start + i;
      const blank = text.trim() === "";
      const maps =
        line < record.end &&
        blank === (lineAt(this.source, record.parent, line).rest.trim() === "");
      return maps
        ? { kind: "text", text: text + this.eol, level: record.parent, line }
        : { kind: "text", text: text + this.eol, level: null, line: -1 };
    });
  }

  private blockquote(node: Node, record: BlockRecord | null): Chunk[] {
    const inner: Chunk[] = [];
    const alert = node.attrs.alert as string | null;
    const before = record?.node.attrs.alert as string | null | undefined;
    const { lead, trail } = record ? this.edges(record) : { lead: null, trail: null };
    if (alert && alert !== before) inner.push(this.text(`[!${alert.toUpperCase()}]`));
    let blankBefore = false;
    if (lead) {
      const keep = before && alert !== before ? { ...lead, from: lead.from + 1 } : lead;
      if (keep.to > keep.from) inner.push(keep);
      blankBefore = splitLine(this.source, record as BlockRecord, lead.to - 1).rest.trim() === "";
    }
    // The marker line is a paragraph: a first block that cannot interrupt one needs a blank line.
    let first: Node | undefined;
    node.forEach((child) => {
      if (!first && !(child.type.name === "paragraph" && blankParagraph(child))) first = child;
    });
    if (
      alert &&
      first &&
      first.type.name !== "paragraph" &&
      !canFollowParagraph(first) &&
      !blankBefore
    )
      inner.push(this.text(""));
    inner.push(...this.children(node, record, record !== null, { tight: false }));
    if (trail) inner.push(trail);
    if (!inner.length) inner.push(this.raw(this.eol));
    const style = record ? splitLine(this.source, record, record.start).prefix || "> " : "> ";
    const blank = style.trimEnd();
    // After a bare `>`, the parser takes one space of the content as part of the marker.
    const spaced = /[ \t]$/.test(style) ? style : `${style} `;
    return this.lift(inner, record, (line) =>
      line.trim() === "" ? blank : /^[ \t]/.test(line) ? spaced : style,
    );
  }

  /**
   * A list right after one of the same type written with the same marker would merge with it:
   * switch marker. `prevMarker` is what the previous list was written with.
   */
  private listMarker(node: Node, prev: Node | null, prevMarker: string | null): string {
    const own = ownMarker(node);
    return prev?.type === node.type && prevMarker === own ? (ALTERNATE_MARKER[own] ?? own) : own;
  }

  private numbering(list: BlockRecord | null): "same" | "sequence" | "kept" {
    if (!list || list.children.length < 2) return "sequence";
    const numbers = list.children.map((item) =>
      Number.parseInt(splitLine(this.source, list, item.start).prefix.trim(), 10),
    );
    if (numbers.every((n) => n === numbers[0])) return "same";
    return numbers.every((n, i) => n === (numbers[0] as number) + i) ? "sequence" : "kept";
  }

  private list(node: Node, record: BlockRecord | null, marker: string): Chunk[] {
    const ordered = node.type.name === "ordered_list";
    const numbering = ordered ? this.numbering(record) : "sequence";
    const start = node.attrs.start as number;
    const firstItem = record?.children[0];
    // New items take the indentation and spacing the list's first item was written with.
    // Tabs only mean the same at the same column: new items get the spaces they stood for.
    const firstPrefix = firstItem
      ? expandTabs(
          splitLine(this.source, record as BlockRecord, firstItem.start).prefix,
          lineAt(this.source, (record as BlockRecord).parent, firstItem.start).col,
        )
      : "";
    const lead = /^\s*/.exec(firstPrefix)?.[0] ?? "";
    const spacing = /\s*$/.exec(firstPrefix)?.[0] || " ";
    const out: Chunk[] = [];
    let number = start - 1;
    let prevItem: BlockRecord | null = null;
    node.forEach((item, _offset, index) => {
      const itemRecord = this.claim(item);
      const inPlace = record && itemRecord?.parent === record ? itemRecord : null;
      const chunks = this.item(item, itemRecord, node.attrs.tight as boolean);
      const original =
        inPlace && firstLineOrigin(chunks[0]) === inPlace.start
          ? splitLine(this.source, record as BlockRecord, inPlace.start).prefix
          : null;
      const originalNumber = original === null ? Number.NaN : Number.parseInt(original.trim(), 10);
      if (numbering === "same" || index === 0) number = start;
      else if (numbering === "kept" && !Number.isNaN(originalNumber)) number = originalNumber;
      else number++;
      const wanted = ordered ? `${number}${marker}` : marker;
      if (index > 0) {
        const adjacent = inPlace && prevItem && inPlace.prev === prevItem;
        if (adjacent && inPlace.start > (prevItem as BlockRecord).end) {
          const gap: Chunk = {
            kind: "lines",
            level: record,
            from: (prevItem as BlockRecord).end,
            to: inPlace.start,
          };
          out.push(...this.lift([gap], record, () => ""));
        } else if (!adjacent && !node.attrs.tight) out.push(this.text(""));
      }
      // Tabs in the marker's spacing widen to the column they reach where the item starts.
      const col = inPlace
        ? lineAt(this.source, (record as BlockRecord).parent, inPlace.start).col
        : 0;
      out.push(...this.itemLines(chunks, record, original, wanted, { lead, spacing, col }));
      prevItem = itemRecord;
    });
    return out;
  }

  /**
   * Puts an item's lines under its marker: the original one while it still says the same thing,
   * otherwise `wanted` with the list's indentation and spacing, and continuation lines indented
   * to match.
   */
  private itemLines(
    chunks: Chunk[],
    list: BlockRecord | null,
    original: string | null,
    wanted: string,
    style: { lead: string; spacing: string; col: number },
  ): Chunk[] {
    const { spacing, col } = style;
    const lead = original ? (/^\s*/.exec(original)?.[0] ?? "") : style.lead;
    if (!chunks.length) return [this.text(`${lead}${wanted}`)];
    const [first, rest] = this.splitFirst(chunks);
    const firstText = this.materialize(first);
    const blankFirst = firstText.trim() === "";
    const fits =
      original !== null && original.trim() === wanted && (blankFirst || /\s$/.test(original));
    // Indented code opening the item needs a single space: more would be part of the code.
    const space = /^ {4}/.test(firstText)
      ? " "
      : (original && /\s+$/.exec(original)?.[0]) || spacing;
    const prefix = fits ? (original as string) : `${lead}${wanted}${blankFirst ? "" : space}`;
    // The content starts after the spaces that follow the marker, unless they are more than four.
    const marker = prefix.trimEnd();
    const gap =
      columns(prefix, col) - columns(marker, col) + (/^ */.exec(firstText)?.[0].length ?? 0);
    const width = columns(marker, col) + (blankFirst || gap > 4 ? 1 : gap);
    const indent = " ".repeat(width);
    const reuse = original !== null && columns(original, col) === columns(prefix, col);
    const indented = (line: string) => (line.trim() === "" ? "" : indent);
    if (!fits && thematicBreak(prefix + (splitLines(firstText)[0] ?? "").trimEnd())) {
      // The content starts on the line after the marker instead.
      return [this.raw(prefix.trimEnd() + this.eol), ...this.lift(chunks, null, indented)];
    }
    const head = fits
      ? this.lift([first], list, () => prefix)
      : [{ kind: "text", text: prefix + firstText, level: null, line: -1 } as Chunk];
    const body = this.lift(rest, reuse ? list : null, indented);
    return [...head, ...body];
  }

  /** Chunks for a list item, at the level of the list it was parsed in. */
  private item(node: Node, record: BlockRecord | null, tight: boolean): Chunk[] {
    if (record && this.unchanged(node, record)) {
      return [{ kind: "lines", level: record.parent, from: record.start, to: record.end }];
    }
    const checked = node.attrs.checked as boolean | null;
    const box = checked === null ? "" : checked ? "[x] " : "[ ] ";
    const inner: Chunk[] = [];
    const { lead, trail } = record ? this.edges(record) : { lead: null, trail: null };
    if (lead) inner.push(lead);
    else if (box && node.childCount > 1 && blankParagraph(node.child(0))) {
      // A task box is paragraph text: the next block starts on a line of its own, after a blank
      // line if it cannot interrupt a paragraph.
      inner.push(this.raw(this.eol));
      if (!canFollowParagraph(node.child(1))) inner.push(this.raw(this.eol));
    }
    inner.push(...this.children(node, record, record !== null, { tight }));
    if (trail) inner.push(trail);
    if (!inner.length) return box ? [this.text(box.trimEnd())] : [];

    const [first, rest] = this.splitFirst(inner);
    const origin = firstLineOrigin(first);
    const originalBox =
      record && first.level === record && origin === record.start
        ? splitLine(this.source, record, origin).prefix
        : null;
    const boxFits =
      originalBox !== null &&
      (checked === null
        ? originalBox === ""
        : /^\[[xX]\]/.test(originalBox) === checked && originalBox !== "");
    let head: Chunk[];
    if (boxFits) head = this.lift([first], record, () => "");
    else {
      const content = this.materialize(first);
      const toggled = originalBox ? originalBox.replace(/^\[.\]/, checked ? "[x]" : "[ ]") : box;
      const text =
        checked === null
          ? content
          : content.trim()
            ? toggled + content
            : toggled.trimEnd() + content;
      head = [
        {
          kind: "text",
          text,
          level: record?.parent ?? null,
          line: originalBox !== null ? origin : -1,
        },
      ];
    }
    const body = record && originalBox === null ? this.withoutBox(rest, record) : rest;
    return [...head, ...this.lift(body, record, () => "")];
  }

  /** The item's original first line, moved down by a new first block, loses its task box. */
  private withoutBox(chunks: Chunk[], record: BlockRecord): Chunk[] {
    const line = record.start;
    const { prefix, rest } = splitLine(this.source, record, line);
    if (!prefix) return chunks;
    return chunks.flatMap((chunk): Chunk[] => {
      if (chunk.level !== record || chunk.kind !== "lines" || chunk.from > line || chunk.to <= line)
        return [chunk];
      const parts: Chunk[] = [];
      if (chunk.from < line) parts.push({ ...chunk, to: line });
      parts.push(this.raw(rest + this.source.lines.eolOf(line)));
      if (chunk.to > line + 1) parts.push({ ...chunk, from: line + 1 });
      return parts;
    });
  }

  private table(node: Node, record: BlockRecord | null): Chunk[] {
    const rows: Chunk[] = [];
    node.forEach((row, _offset, index) => {
      const rowRecord = this.claim(row);
      const inPlace = record && rowRecord?.parent === record ? rowRecord : null;
      if (inPlace && this.unchanged(row, inPlace)) {
        rows.push({ kind: "lines", level: record, from: inPlace.start, to: inPlace.end });
      } else {
        const text = rowMarkdown(row, rowRecord, record, this.current()) + this.eol;
        rows.push({ kind: "text", text, level: record, line: inPlace ? inPlace.start : -1 });
      }
      if (index === 0) {
        const delimiter = delimiterMarkdown(row, record, this.source);
        if (delimiter !== null) rows.push(this.text(delimiter));
        else if (record)
          rows.push({ kind: "lines", level: record, from: record.start + 1, to: record.start + 2 });
      }
    });
    return this.lift(rows, record, () => "");
  }

  /** The whole document. */
  document(doc: Node): string {
    const { lines, top, frontmatter: original } = this.source;
    const frontmatter = doc.attrs.frontmatter as string | null;
    const bodyStart = original?.end ?? 0;
    let out = lines.bom ? "\uFEFF" : "";
    if (frontmatter !== null) {
      out +=
        frontmatter === original?.value ? lines.slice(0, bodyStart) : this.newLines(frontmatter);
    }
    const chunks: Chunk[] = [];
    const firstStart = top[0]?.start ?? lines.count;
    // Blank lines under a removed frontmatter go with it.
    if (frontmatter !== null || !original)
      chunks.push({ kind: "lines", level: null, from: bodyStart, to: firstStart });
    this.doc = doc;
    this.staleLabels = changedLabels(this.source.env, this.current().env);
    this.assignOwners(doc);
    const body = this.children(doc, null, true, { tight: false });
    if (frontmatter !== null && !original && firstStart === bodyStart && body.length)
      out += this.eol;
    chunks.push(...body);
    const last = top[top.length - 1];
    if (last) chunks.push({ kind: "lines", level: null, from: last.end, to: lines.count });
    let text = this.join(chunks);
    if (
      frontmatter === null &&
      text.startsWith("---") &&
      findFrontmatter(new LineIndex(text, false))
    ) {
      // A rule moved to the top must not turn the text down to the next `---` into frontmatter.
      text = `***${text.slice(3)}`;
    }
    out += text;
    return lines.finalEol ? out : stripFinalEol(out);
  }

  /** Concatenates top-level chunks, copying runs of consecutive original lines in one slice. */
  private join(chunks: Chunk[]): string {
    let out = "";
    let from = -1;
    let to = -1;
    for (const chunk of chunks) {
      if (chunk.kind === "lines" && chunk.level === null) {
        if (chunk.from === to) {
          to = chunk.to;
          continue;
        }
        if (to > from) out += this.source.lines.slice(from, to);
        from = chunk.from;
        to = chunk.to;
        continue;
      }
      if (to > from) out += this.source.lines.slice(from, to);
      from = to = -1;
      out += this.materialize(chunk);
    }
    if (to > from) out += this.source.lines.slice(from, to);
    return out;
  }
}

/** Markdown for `doc`: original bytes for everything that did not change. */
export function serializeMarkdown(doc: Node, source: SourceMap): string {
  return new Writer(source).document(doc);
}

/** Markdown for a document that has no source (a new document, or a copied slice). */
export function toMarkdown(doc: Node): string {
  return serializeMarkdown(doc, parseMarkdown("").source);
}
