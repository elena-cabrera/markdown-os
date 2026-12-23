import type { Node } from "prosemirror-model";
import { writableStart } from "../schema.ts";
import {
  ALTERNATE_MARKER,
  type ChildOptions,
  canFollow,
  canFollowParagraph,
  closesWithQuoteLine,
  columns,
  endingParagraph,
  LIST_TYPES,
  lastItemColumn,
  needsBlankLine,
  ownMarker,
  quoteClosing,
  thematicBreak,
} from "./adjacency.ts";
import { append } from "./arrays.ts";
import { authoredLines } from "./authored.ts";
import { freeMarker } from "./canonical.ts";
import { type Chunk, firstLineOrigin, type LinesChunk } from "./chunks.ts";
import { identical, sameContent } from "./equal.ts";
import { missingHtmlClose } from "./html-block.ts";
import { changedLabels, definitions, usesLabel } from "./labels.ts";
import { leafMarkdown, missingFence } from "./leaf.ts";
import { emptyLine, splitLines, stripFinalEol } from "./lines.ts";
import { parseMarkdown } from "./parse.ts";
import { blankParagraph } from "./reading.ts";
import { settle, verifiedWindows, type WrittenBlocks } from "./settle.ts";
import {
  type BlockRecord,
  expandTabs,
  lineAt,
  linesAt,
  movedLinesAt,
  prefixAt,
  type SourceMap,
  splitLine,
} from "./source.ts";
import { delimiterMarkdown, rowMarkdown } from "./table.ts";

/** Where a block is written, as its container's children see it. */
interface Place {
  /** It follows the block it followed in the source, or is still the first one. */
  adjacent: boolean;
  prev: Node | null;
  /** The block before it was written again: its end may be where this one starts. */
  prevChanged: boolean;
  /** How the block before it is written. */
  prevChunks: Chunk[];
  /** The marker a list must be written with, null for other blocks. */
  marker: string | null;
  /** A loose list writes a blank line between any two of its items. */
  apart: boolean;
}

/** A top-level block in the body's chunks (see `WrittenBlocks`). */
interface Group {
  node: Node;
  sepStart: number;
  bodyStart: number;
  verbatim: boolean;
  anchored: boolean;
  last: boolean;
  marker: string | null;
  /** For a loose list, its text with every item apart (see `WrittenBlocks.apart`). */
  apart: (() => string) | null;
}

class Writer {
  private readonly eol: string;
  private readonly cache = new WeakMap<Node, boolean>();

  private readonly source: SourceMap;
  /**
   * Splits and copies give several blocks the same id, but only one of them can stand for the
   * original lines; the others are new. This is the position of that one: unchanged if one is,
   * then still in the same container, then still after the same block, then the first.
   */
  private readonly owners = new Map<number, { pos: number; score: number }>();
  /** Records written as their original lines, so nothing inside them can be used again. */
  private readonly whole = new Set<BlockRecord>();
  private doc: Node | null = null;
  /** Labels the edit defined, removed or redefined: text using them must be written again. */
  private staleLabels = new Set<string>();
  private live: SourceMap | null = null;
  private definitionsKey = "";
  /** Top-level blocks as written, by where their chunks start in the body. */
  private readonly groups: Group[] = [];
  /** Indices of the groups that are not verbatim and anchored. */
  private readonly moved: number[] = [];

  constructor(source: SourceMap) {
    this.source = source;
    this.eol = source.lines.eol;
  }

  /**
   * The source as rewritten blocks must see it: with the link and footnote definitions the
   * document has now, not those it was parsed with.
   */
  private current(): SourceMap {
    if (!this.live) {
      const { env, key } = definitions(this.doc as Node);
      this.live = { ...this.source, env };
      this.definitionsKey = key;
    }
    return this.live;
  }

  private lookup(node: Node): BlockRecord | null {
    const sid = node.attrs.sid as number | null | undefined;
    const record = sid == null ? undefined : this.source.records.get(sid);
    return record && record.node.type === node.type ? record : null;
  }

  /**
   * Chooses `owners` among the children of `parent`, whose content starts at `start`.
   * `container` is the record `parent` stands for, undefined for a new container.
   */
  private assignOwners(
    parent: Node,
    start: number,
    container: BlockRecord | null | undefined,
  ): void {
    let prevRecord: BlockRecord | null = null;
    parent.forEach((child, offset) => {
      const record = this.lookup(child);
      const unchanged = !!record && this.unchanged(child, record);
      if (record) {
        const sid = child.attrs.sid as number;
        const score =
          (unchanged ? 4 : 0) +
          (record.parent === container ? 2 : 0) +
          (record.prev === prevRecord ? 1 : 0);
        if (score > (this.owners.get(sid)?.score ?? -1))
          this.owners.set(sid, { pos: start + offset, score });
      }
      if (!unchanged && !child.isTextblock && !child.isAtom)
        this.assignOwners(child, start + offset + 1, record ?? undefined);
      prevRecord = record;
    });
  }

  /** The record the block at `pos` stands for, if it is the occurrence that may use it. */
  private claim(node: Node, pos: number): BlockRecord | null {
    const record = this.lookup(node);
    if (!record || this.owners.get(node.attrs.sid as number)?.pos !== pos) return null;
    for (let outer = record.parent; outer; outer = outer.parent) {
      if (this.whole.has(outer)) return null;
    }
    return record;
  }

  private unchanged(node: Node, record: BlockRecord): boolean {
    let same = this.cache.get(node);
    if (same === undefined) {
      same =
        (node === record.node || identical(node, record.node)) &&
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

  /**
   * Text of a chunk as seen inside its own level. `moved`: it will not get its original
   * container prefixes, so it may start at another column.
   */
  private materialize(chunk: Chunk, moved = false): string {
    if (chunk.kind === "text") return chunk.text;
    const lines = moved ? movedLinesAt : linesAt;
    return lines(this.source, chunk.level, chunk.from, chunk.to);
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
          const text = prefixAt(this.source, container, chunk.line) + chunk.text;
          out.push({ kind: "text", text, level: container.parent, line: chunk.line });
          index++;
          continue;
        }
      }
      let text = "";
      for (const line of splitLines(this.materialize(chunk, true)))
        text += prefix(line, index++) + line;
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
    start: number,
    record: BlockRecord | null,
    options: ChildOptions,
  ): Chunk[] {
    const out: Chunk[] = [];
    const top = node.type === node.type.schema.topNodeType;
    let prev: Node | null = null;
    let prevRecord: BlockRecord | null = null;
    let prevMarker: string | null = null;
    let prevChanged = false;
    let prevChunks: Chunk[] = [];
    node.forEach((given, offset, index) => {
      const pos = start + offset;
      const childRecord = this.claim(given, pos);
      const gapStart = prevRecord?.end ?? 0;
      // Still after what it followed in the source (or still first), in the same container.
      const adjacent = !!(
        childRecord &&
        childRecord.parent === record &&
        childRecord.prev === prevRecord &&
        (prev === null) === (prevRecord === null)
      );
      // In a tight item a block goes right under the one above, in a style that can.
      const child =
        options.tight && prev && !canFollow(prev, given) ? endingParagraph(given) : given;
      const changed = !(childRecord && this.unchanged(child, childRecord));
      // Two lists that were apart in the source (blank lines after an empty item) still are.
      const apart = adjacent && !changed && !prevChanged;
      const marker = LIST_TYPES.has(child.type.name)
        ? apart
          ? ownMarker(child)
          : this.listMarker(child, prev, prevMarker, node.maybeChild(index + 1))
        : null;
      const place = { adjacent, prev, prevChanged, prevChunks, marker };
      const write = (apart: boolean) => {
        const chunks = this.block(child, pos, childRecord, { ...place, apart });
        return place.prev && !adjacent && LIST_TYPES.has(place.prev.type.name)
          ? this.dedent(chunks, child, lastItemColumn(this.join(place.prevChunks)))
          : chunks;
      };
      const chunks = write(false);
      if (!chunks.length) return;
      if (prev) {
        const fence = prevRecord && !prevChanged ? missingFence(prevRecord, this.source) : null;
        if (fence) out.push(this.raw(fence + this.eol));
        const close = prev.type.name === "html_block" ? missingHtmlClose(prev.attrs.html) : null;
        if (close !== null) out.push(this.text(close));
      }
      const sepStart = out.length;
      if (prev) {
        if (adjacent && childRecord && childRecord.start > gapStart) {
          out.push({ kind: "lines", level: record, from: gapStart, to: childRecord.start });
        } else if (
          adjacent
            ? // Blocks that kept their kind still part where they did.
              !(sameKind(child, childRecord) && sameKind(prev, prevRecord)) &&
              !canFollow(prev, child) &&
              // A block that ran to the end of its container can end with the blank line.
              this.source.lines.content(gapStart - 1).trim() !== ""
            : needsBlankLine(prev, child, options)
        ) {
          append(out, this.separator(prev, child, prevChunks, options));
        }
      }
      if (top) {
        const verbatim = !changed && chunks.length === 1 && chunks[0]?.kind === "lines";
        const anchored = verbatim && adjacent && !prevChanged;
        if (!anchored) this.moved.push(this.groups.length);
        this.groups.push({
          node: child,
          sepStart,
          bodyStart: out.length,
          verbatim,
          anchored,
          last: !!childRecord && childRecord === this.source.top[this.source.top.length - 1],
          marker,
          apart:
            LIST_TYPES.has(child.type.name) && !child.attrs.tight
              ? () => this.join(this.seal(write(true)))
              : null,
        });
      }
      append(out, chunks);
      prev = child;
      prevRecord = childRecord;
      prevMarker = marker;
      prevChanged = changed;
      prevChunks = chunks;
    });
    return out;
  }

  /**
   * What parts `next` from `prev` (written as `prevChunks`) when it cannot come right under it:
   * in a tight item, the bare `>` line that closes the quote `prev` ends in, if that is enough
   * and it is not there yet (see `closesWithQuoteLine`); else a blank line.
   */
  private separator(prev: Node, next: Node, prevChunks: Chunk[], options: ChildOptions): Chunk[] {
    const quoted = prev.type.name === "blockquote" && next.type.name === "blockquote";
    if (options.tight && !quoted && closesWithQuoteLine(prev)) {
      const last = prevChunks[prevChunks.length - 1];
      const line = (splitLines(last ? this.materialize(last) : "").pop() ?? "").replace(
        /[\r\n]+$/,
        "",
      );
      if (/^[ \t>]*>[ \t]*$/.test(line)) return [];
      const closing = quoteClosing(line);
      if (closing !== null) return [this.text(closing)];
    }
    return [this.raw(this.eol)];
  }

  /**
   * A block's own indentation means nothing where it was, but right after a list it would put
   * the block inside the list's last item, whose content starts at `column`: its lines lose as
   * many leading spaces as take its first line out of the item, and no more, so that what was
   * outside the block before still is. Raw HTML goes on from its first line whatever the
   * indentation of the others, which may be preformatted text.
   */
  private dedent(chunks: Chunk[], node: Node, column: number): Chunk[] {
    const lines = splitLines(chunks.map((chunk) => this.materialize(chunk, true)).join(""));
    const width = (/^ */.exec(lines[0] ?? "")?.[0].length ?? 0) - Math.max(column - 1, 0);
    if (width <= 0) return chunks;
    const indent = new RegExp(`^ {0,${width}}`);
    const html = node.type.name === "html_block";
    return [
      this.raw(lines.map((line, i) => (html && i > 0 ? line : line.replace(indent, ""))).join("")),
    ];
  }

  /**
   * Chunks for a block, at the level of the container it was parsed in. `place.prev` is the block
   * before it, whose markup may clash with its own when they were not neighbours in the source;
   * `place.marker` is the one a list must be written with.
   */
  private block(node: Node, pos: number, record: BlockRecord | null, place: Place): Chunk[] {
    const { adjacent, marker } = place;
    const prev = adjacent && !place.prevChanged ? null : place.prev;
    const isList = marker !== null;
    // An indented code block right after a footnote or another indented code block would join
    // it, as it would join a list whose last item it reaches.
    const indentedJoins =
      !!prev &&
      node.type.name === "code_block" &&
      node.attrs.fence === null &&
      (LIST_TYPES.has(prev.type.name)
        ? this.codeIndent(node, record) >= lastItemColumn(this.join(place.prevChunks))
        : (prev.type.name === "source_block" && prev.attrs.kind === "footnote") ||
          (prev.type.name === "code_block" && prev.attrs.fence === null));
    const keepsMarkup = isList
      ? marker === ownMarker(node)
      : !(indentedJoins && node.attrs.fence === null);
    if (record && this.unchanged(node, record)) {
      if (keepsMarkup)
        return [{ kind: "lines", level: record.parent, from: record.start, to: record.end }];
      this.whole.delete(record);
    }
    switch (node.type.name) {
      case "blockquote":
        return this.blockquote(node, pos, record);
      case "bullet_list":
      case "ordered_list":
        return this.list(node, pos, record, marker ?? ownMarker(node), !adjacent, place.apart);
      case "table":
        return this.table(node, pos, record);
      default: {
        const markdown = leafMarkdown(node, record, this.current(), { indentedJoins });
        return markdown ? this.leafLines(markdown, record, adjacent) : [];
      }
    }
  }

  /** Columns indenting the first line of indented code, as it was or as it would be written. */
  private codeIndent(node: Node, record: BlockRecord | null): number {
    const line =
      record && this.unchanged(node, record)
        ? lineAt(this.source, record.parent, record.start).rest
        : `    ${node.textContent}`;
    return columns(/^[ \t]*/.exec(line)?.[0] ?? "", 0);
  }

  /**
   * A rewritten leaf, one chunk per line. The lines the edit left alone at its ends stand for
   * themselves, the others for the block's original line at the same place when both are empty,
   * both only spaces or both hold text, so containers give them that line's own prefix (`>>`, a
   * lazy continuation, a tab after a list marker); the first line always stands for the block's
   * first line. The spaces of a line holding nothing else are its container's prefix, not code's:
   * such a line takes a new one. Where the block was, its lines also keep the author's spaces
   * (see `authored.ts`). Each line keeps the ending of the original line whose text it carries,
   * a new one takes the file's.
   */
  private leafLines(markdown: string, record: BlockRecord | null, inPlace: boolean): Chunk[] {
    if (!record) return [this.text(markdown)];
    const { lines } = this.source;
    const kind = (text: string) => (emptyLine(text) ? 0 : text.trim() === "" ? 1 : 2);
    const authored = inPlace ? authoredLines(record, this.source) : null;
    const texts = markdown.split("\n");
    const originals: string[] = [];
    for (let line = record.start; line < record.end; line++)
      originals.push(lineAt(this.source, record.parent, line).rest);
    const fits = (text: string, original: string | undefined): original is string =>
      original !== undefined && kind(text) === kind(original);
    const same = (i: number, at: number) => {
      const [text, original] = [texts[i] as string, originals[at]];
      return !!authored && fits(text, original) && authored(text, original) === original;
    };
    // Lines the edit left alone at either end stand for themselves.
    const [n, m] = [texts.length, originals.length];
    let head = 0;
    while (head < Math.min(n, m) && same(head, head)) head++;
    let tail = 0;
    while (tail < Math.min(n, m) - head && same(n - 1 - tail, m - 1 - tail)) tail++;
    return texts.map((text, i): Chunk => {
      const at = i >= n - tail ? i - n + m : i < m - tail ? i : null;
      const eol = at === null ? this.eol : lines.eolOf(record.start + at);
      // The first line stays where the block starts, after its prefix and as far in.
      const place = i === 0 && at !== null ? 0 : at;
      const original = place === null ? undefined : originals[place];
      if (!fits(text, original)) return this.raw((authored?.(text) ?? text) + eol);
      const line = record.start + (place as number);
      const own = authored?.(text, original);
      if (own === original && eol === lines.eolOf(line))
        return { kind: "lines", level: record.parent, from: line, to: line + 1 };
      return { kind: "text", text: (own ?? text) + eol, level: record.parent, line };
    });
  }

  private blockquote(node: Node, pos: number, record: BlockRecord | null): Chunk[] {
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
    append(inner, this.children(node, pos + 1, record, { tight: false }));
    if (trail) inner.push(trail);
    if (!inner.length) inner.push(this.raw(this.eol));
    const style = (record && prefixAt(this.source, record, record.start)) || "> ";
    const blank = style.trimEnd();
    // After a bare `>`, the parser takes one space of the content as part of the marker.
    const spaced = /[ \t]$/.test(style) ? style : `${style} `;
    return this.lift(inner, record, (line) =>
      emptyLine(line) ? blank : /^[ \t]/.test(line) ? spaced : style,
    );
  }

  /**
   * A list next to one of the same type written with the same marker would merge with it: it
   * switches marker. `prevMarker` is what the list before it was written with; the author's list
   * after it keeps its own, so the new one gives way.
   */
  private listMarker(
    node: Node,
    prev: Node | null,
    prevMarker: string | null,
    next: Node | null,
  ): string {
    const own = ownMarker(node);
    const record = next?.type === node.type ? this.lookup(next) : null;
    const avoid = [
      prev?.type === node.type ? prevMarker : null,
      next && record && this.unchanged(next, record) ? ownMarker(next) : null,
    ];
    if (!avoid.includes(own)) return own;
    const alternate = ALTERNATE_MARKER[own] ?? own;
    return avoid.includes(alternate) ? freeMarker(node, avoid) : alternate;
  }

  private numbering(list: BlockRecord | null): "same" | "sequence" | "kept" {
    if (!list || list.children.length < 2) return "sequence";
    const numbers = list.children.map((item) =>
      Number.parseInt(splitLine(this.source, list, item.start).prefix.trim(), 10),
    );
    if (numbers.every((n) => n === numbers[0])) return "same";
    return numbers.every((n, i) => n === (numbers[0] as number) + i) ? "sequence" : "kept";
  }

  /**
   * `moved`: the list is not where it was, so its tabs stand for other widths. `apart`: a loose
   * list's items are apart by a blank line even where they were not (see `seams`).
   */
  private list(
    node: Node,
    pos: number,
    record: BlockRecord | null,
    marker: string,
    moved: boolean,
    apart: boolean,
  ): Chunk[] {
    const ordered = node.type.name === "ordered_list";
    const numbering = ordered ? this.numbering(record) : "sequence";
    const start = writableStart(node.attrs.start);
    const firstItem = record?.children[0];
    // New items take the indentation and spacing the list's first item was written with.
    // Tabs only mean the same at the same column: new items get the spaces they stood for.
    const firstPrefix = firstItem
      ? expandTabs(
          splitLine(this.source, record as BlockRecord, firstItem.start).prefix,
          lineAt(this.source, (record as BlockRecord).parent, firstItem.start).col,
        )
      : "";
    const indentation = (prefix: string) => ({
      lead: /^\s*/.exec(prefix)?.[0] ?? "",
      spacing: /\s*$/.exec(prefix)?.[0] || " ",
    });
    const out: Chunk[] = [];
    let number = start - 1;
    let prevItem: BlockRecord | null = null;
    const claimed: (BlockRecord | null)[] = [];
    node.forEach((item, offset) => {
      claimed.push(this.claim(item, pos + 1 + offset));
    });
    const places = claimed.map((itemRecord) =>
      record && itemRecord?.parent === record ? itemRecord : null,
    );
    // Items that follow the item they followed in the source.
    const adjacent = places.map(
      (inPlace, index) => !!inPlace?.prev && inPlace.prev === claimed[index - 1],
    );
    // Set apart, a list keeps the blank lines it had and takes one where items were taken out,
    // put in or moved; with no such place, under the item that had blank lines in it, else before
    // its last item. One is enough to keep it loose.
    const seams = adjacent.includes(false, 1);
    const loose = places.findIndex((item) => !!item && blankBetween(item));
    const seam = Math.min(loose < 0 ? node.childCount : loose + 1, node.childCount - 1);
    const setApart = (index: number) => !adjacent[index] || (!seams && index === seam);
    node.forEach((item, offset, index) => {
      const itemPos = pos + 1 + offset;
      const itemRecord = claimed[index] as BlockRecord | null;
      const inPlace = places[index] as BlockRecord | null;
      // In a loose list, an item of the author's whose blocks had no blank line between them
      // still has none: the blank lines elsewhere keep the list loose.
      const tight = !!node.attrs.tight || (!!itemRecord && !blankBetween(itemRecord));
      const chunks = this.item(item, itemPos, itemRecord, tight);
      const written =
        inPlace && firstLineOrigin(chunks[0]) === inPlace.start
          ? prefixAt(this.source, record as BlockRecord, inPlace.start)
          : null;
      const original = moved && written?.includes("\t") ? null : written;
      const originalNumber = written === null ? Number.NaN : Number.parseInt(written.trim(), 10);
      if (numbering === "same" || index === 0) number = start;
      else if (numbering === "kept" && !Number.isNaN(originalNumber)) number = originalNumber;
      else number++;
      const wanted = ordered ? `${writableStart(number)}${marker}` : marker;
      if (index > 0) {
        const neighbours = adjacent[index];
        if (neighbours && inPlace && inPlace.start > (prevItem as BlockRecord).end) {
          const gap: Chunk = {
            kind: "lines",
            level: record,
            from: (prevItem as BlockRecord).end,
            to: inPlace.start,
          };
          append(
            out,
            this.lift([gap], record, () => ""),
          );
        } else if (
          !node.attrs.tight &&
          ((apart && setApart(index)) || (!neighbours && apartInSource(record, places, index)))
        )
          out.push(this.text(""));
      }
      // Tabs in the marker's spacing widen to the column they reach where the item starts.
      const col = inPlace
        ? lineAt(this.source, (record as BlockRecord).parent, inPlace.start).col
        : 0;
      // An item still in place whose first line is new keeps its own indentation and spacing.
      const own =
        inPlace && expandTabs(prefixAt(this.source, record as BlockRecord, inPlace.start), col);
      const style = { ...indentation(own || firstPrefix), col };
      let lines = this.itemLines(chunks, record, original, wanted, style);
      if (itemRecord && !inPlace && !this.itemReadsTheSame(lines, item)) {
        // Lines that were lazy where the item was are not once it moves: written again.
        this.whole.delete(itemRecord);
        const fresh = this.item(item, itemPos, null, tight);
        lines = this.itemLines(fresh, record, null, wanted, style);
      }
      append(out, lines);
      prevItem = itemRecord;
    });
    return out;
  }

  /** Whether an item's lines, alone, read as one list holding just that item. */
  private itemReadsTheSame(chunks: Chunk[], item: Node): boolean {
    const text = chunks.map((chunk) => this.materialize(chunk, true)).join("");
    const { doc } = parseMarkdown(text, { records: false, env: this.current().env });
    const list = doc.childCount === 1 ? doc.child(0) : null;
    return !!list && list.childCount === 1 && sameContent(list.child(0), item);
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
    const blankFirst = this.materialize(first).trim() === "";
    const fits =
      original !== null && original.trim() === wanted && (blankFirst || /\s$/.test(original));
    // Under a new marker the first line starts at another column.
    const firstText = this.materialize(first, !fits);
    // Indented code opening the item needs a single space: more would be part of the code. So
    // does text already indented, when the usual spacing would take it to four spaces or more.
    const opening = /^ */.exec(firstText)?.[0].length ?? 0;
    const usual = (original && /\s+$/.exec(original)?.[0]) || spacing;
    const space = opening >= 4 || opening + columns(usual, 0) > 4 ? " " : usual;
    const prefix = fits ? (original as string) : `${lead}${wanted}${blankFirst ? "" : space}`;
    // The content starts after the spaces that follow the marker, unless they are more than four.
    const marker = prefix.trimEnd();
    const gap = columns(prefix, col) - columns(marker, col) + opening;
    const absorbs = !blankFirst && gap <= 4;
    const width = columns(marker, col) + (absorbs ? gap : 1);
    // Spaces opening the first line become part of the marker's gap: the other lines move left by
    // as much, unless one of them has fewer and would fall out of the item.
    const absorbed = absorbs ? opening : 0;
    const reuse = original !== null && columns(original, col) === columns(prefix, col);
    const shifts =
      reuse ||
      rest.every((chunk) =>
        splitLines(this.materialize(chunk, true)).every(
          (line) => line.trim() === "" || (/^ */.exec(line)?.[0].length ?? 0) >= absorbed,
        ),
      );
    if (!shifts || (!fits && thematicBreak(prefix + (splitLines(firstText)[0] ?? "").trimEnd()))) {
      // The content starts on the line after the marker instead, every line in its place.
      const under = " ".repeat(columns(marker, col) + 1);
      return [
        this.raw(marker + this.eol),
        ...this.lift(chunks, null, (line) => (emptyLine(line) ? "" : under)),
      ];
    }
    const indent = " ".repeat(width - absorbed);
    const indented = (line: string) => (emptyLine(line) ? "" : indent);
    const head = fits
      ? this.lift([first], list, () => prefix)
      : [{ kind: "text", text: prefix + firstText, level: null, line: -1 } as Chunk];
    const body = this.lift(rest, reuse ? list : null, indented);
    return [...head, ...body];
  }

  /** Chunks for a list item, at the level of the list it was parsed in. */
  private item(given: Node, pos: number, record: BlockRecord | null, tight: boolean): Chunk[] {
    if (record && this.unchanged(given, record)) {
      return [{ kind: "lines", level: record.parent, from: record.start, to: record.end }];
    }
    const checked = given.attrs.checked as boolean | null;
    const box = checked === null ? "" : checked ? "[x] " : "[ ] ";
    const node = box && tight ? this.underBox(given) : given;
    const inner: Chunk[] = [];
    const { lead, trail } = record ? this.edges(record) : { lead: null, trail: null };
    if (lead) inner.push(lead);
    else if (box && node.childCount > 1 && blankParagraph(node.child(0))) {
      // A task box is paragraph text: the next block starts on a line of its own, after a blank
      // line if it cannot interrupt a paragraph.
      inner.push(this.raw(this.eol));
      if (!canFollowParagraph(node.child(1))) inner.push(this.raw(this.eol));
    }
    append(inner, this.children(node, pos + 1, record, { tight }));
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

  /**
   * A task box on an item's blank first line is paragraph text: the block under it is written in
   * a style that ends a paragraph (a blank line between would make the list loose).
   */
  private underBox(item: Node): Node {
    const next = item.maybeChild(1);
    if (!next || !blankParagraph(item.child(0))) return item;
    const restyled = endingParagraph(next);
    return restyled === next ? item : item.copy(item.content.replaceChild(1, restyled));
  }

  /** The item's original first line, moved down by a new first block, loses its task box. */
  private withoutBox(chunks: Chunk[], record: BlockRecord): Chunk[] {
    const line = record.start;
    const { prefix, rest } = splitLine(this.source, record, line);
    if (!prefix) return chunks;
    return chunks.flatMap((chunk): Chunk[] => {
      if (chunk.level !== record) return [chunk];
      if (chunk.kind === "text") return chunk.line === line ? [{ ...chunk, line: -1 }] : [chunk];
      if (chunk.from > line || chunk.to <= line) return [chunk];
      const parts: Chunk[] = [];
      if (chunk.from < line) parts.push({ ...chunk, to: line });
      parts.push(this.raw(rest + this.source.lines.eolOf(line)));
      if (chunk.to > line + 1) parts.push({ ...chunk, from: line + 1 });
      return parts;
    });
  }

  private table(node: Node, pos: number, record: BlockRecord | null): Chunk[] {
    const rows: Chunk[] = [];
    node.forEach((row, offset, index) => {
      const rowRecord = this.claim(row, pos + 1 + offset);
      const inPlace = record && rowRecord?.parent === record ? rowRecord : null;
      if (inPlace && this.unchanged(row, inPlace)) {
        rows.push({ kind: "lines", level: record, from: inPlace.start, to: inPlace.end });
      } else {
        const eol = inPlace ? this.source.lines.eolOf(inPlace.start) : this.eol;
        const text = rowMarkdown(row, rowRecord, record, this.current()) + eol;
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
    const firstStart = top[0]?.start ?? lines.count;
    // Blank lines under a removed frontmatter go with it.
    const head: Chunk[] =
      frontmatter !== null || !original
        ? [{ kind: "lines", level: null, from: bodyStart, to: firstStart }]
        : [];
    this.doc = doc;
    this.staleLabels = changedLabels(this.source.env, this.current().env);
    this.assignOwners(doc, 0, null);
    for (const [sid, { score }] of this.owners) {
      if (score >= 4) this.whole.add(this.source.records.get(sid) as BlockRecord);
    }
    const body = this.children(doc, 0, null, { tight: false });
    if (frontmatter !== null && !original && firstStart === bodyStart && body.length)
      out += this.eol;
    const last = top[top.length - 1];
    const tail: Chunk[] = last
      ? [{ kind: "lines", level: null, from: last.end, to: lines.count }]
      : [];
    const sealed = this.seal([...body, ...tail]);
    const settled = this.settle(sealed.slice(0, body.length), {
      atStart: frontmatter === null && this.join(head) === "",
      bom: lines.bom,
      tail: this.join(sealed.slice(body.length)),
      finalEol: lines.finalEol,
    });
    out += this.join([...head, ...settled, ...sealed.slice(body.length)]);
    return lines.finalEol ? out : stripFinalEol(out);
  }

  /** `body` with the blocks that do not read back as the document rewritten (see `settle`). */
  private settle(
    body: Chunk[],
    ends: { atStart: boolean; bom: boolean; tail: string; finalEol: boolean },
  ): Chunk[] {
    const { groups } = this;
    const end = (i: number) => groups[i + 1]?.sepStart ?? body.length;
    const text = (from: number, to: number) => this.join(body.slice(from, to));
    const group = (i: number) => groups[i] as Group;
    const blocks: WrittenBlocks = {
      count: groups.length,
      node: (i) => group(i).node,
      sep: (i) => text(group(i).sepStart, group(i).bodyStart),
      body: (i) => text(group(i).bodyStart, end(i)),
      verbatim: (i) => group(i).verbatim,
      anchored: (i) => group(i).anchored,
      last: (i) => group(i).last,
      marker: (i) => group(i).marker,
      apart: (i) => group(i).apart?.() ?? null,
      moved: this.moved,
    };
    const live = this.current();
    const rewritten = settle(blocks, {
      env: live.env,
      notes: live.env.footnotes ?? new Set(),
      eol: this.eol,
      ...ends,
      sourceUnframed: this.source.frontmatter === null,
      verified: verifiedWindows(this.source, this.definitionsKey),
    });
    if (!rewritten.size) return body;
    const out: Chunk[] = [];
    groups.forEach((group, i) => {
      const replaced = rewritten.get(i);
      if (replaced === undefined) append(out, body.slice(group.sepStart, end(i)));
      else out.push(this.raw(replaced));
    });
    return out;
  }

  /**
   * Top-level `chunks` where a lone CR no longer comes right before a line feed, which would read
   * as one CRLF with it: the CR becomes a line feed if it was written again, else the line feed
   * a CRLF.
   */
  private seal(chunks: Chunk[]): Chunk[] {
    const out = [...chunks];
    let prev = -1;
    out.forEach((chunk, i) => {
      const text = this.materialize(chunk);
      if (!text) return;
      const before = out[prev];
      if (text[0] === "\n" && before && this.materialize(before).endsWith("\r")) {
        if (before.kind === "text") out[prev] = this.raw(`${before.text.slice(0, -1)}\n`);
        else out[i] = this.raw(`\r${text}`);
      }
      prev = i;
    });
    return out;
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

/** Whether `node` is still what its record says but for its content: same type, same style. */
function sameKind(node: Node, record: BlockRecord | null): boolean {
  if (record?.node.type !== node.type) return false;
  const kind = (block: Node) => JSON.stringify({ ...block.attrs, sid: null });
  return kind(node) === kind(record.node);
}

/** Whether a container's blocks had a blank line between two of them in the source. */
function blankBetween(record: BlockRecord): boolean {
  return record.children.some(
    (child, k) => k > 0 && child.start > (record.children[k - 1] as BlockRecord).end,
  );
}

/**
 * Whether a loose list had a blank line where item `index`, new or moved, now starts: between
 * the items around it that are still in place (`places`, each item's record in `list` or null),
 * else beside the nearest one. A list with nothing of its own left has its items apart.
 */
function apartInSource(
  list: BlockRecord | null,
  places: readonly (BlockRecord | null)[],
  index: number,
): boolean {
  if (!list) return true;
  const sourceIndex = (k: number) => list.children.indexOf(places[k] as BlockRecord);
  let before = -1;
  for (let k = index - 1; k >= 0 && before < 0; k--) if (places[k]) before = sourceIndex(k);
  let after = -1;
  for (let k = index; k < places.length && after < 0; k++) if (places[k]) after = sourceIndex(k);
  const gap = (k: number) => {
    const next = list.children[k + 1];
    return k >= 0 && !!next && next.start > (list.children[k] as BlockRecord).end;
  };
  if (before >= 0 && after > before) {
    for (let k = before; k < after; k++) if (gap(k)) return true;
    return false;
  }
  if (before > 0) return gap(before - 1);
  if (after >= 0 && after + 1 < list.children.length) return gap(after);
  return true;
}

/** Markdown for `doc`: original bytes for everything that did not change. */
export function serializeMarkdown(doc: Node, source: SourceMap): string {
  return new Writer(source).document(doc);
}

/** Markdown for a document that has no source (a new document, or a copied slice). */
export function toMarkdown(doc: Node): string {
  return serializeMarkdown(doc, parseMarkdown("").source);
}
