import type { Node } from "prosemirror-model";
import {
  ALTERNATE_MARKER,
  type ChildOptions,
  canFollow,
  canFollowParagraph,
  columns,
  LIST_TYPES,
  needsBlankLine,
  ownMarker,
  thematicBreak,
} from "./adjacency.ts";
import { type Chunk, firstLineOrigin, type LinesChunk } from "./chunks.ts";
import { sameContent } from "./equal.ts";
import { changedLabels, definitions, usesLabel } from "./labels.ts";
import { leafMarkdown, missingFence } from "./leaf.ts";
import { splitLines, stripFinalEol } from "./lines.ts";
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
  /** The marker a list must be written with, null for other blocks. */
  marker: string | null;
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
    node.forEach((child, offset) => {
      const pos = start + offset;
      const childRecord = this.claim(child, pos);
      const gapStart = prevRecord?.end ?? 0;
      // Still after what it followed in the source (or still first), in the same container.
      const adjacent = !!(
        childRecord &&
        childRecord.parent === record &&
        childRecord.prev === prevRecord &&
        (prev === null) === (prevRecord === null)
      );
      const changed = !(childRecord && this.unchanged(child, childRecord));
      // Two lists that were apart in the source (blank lines after an empty item) still are.
      const apart = adjacent && !changed && !prevChanged;
      const marker = LIST_TYPES.has(child.type.name)
        ? apart
          ? ownMarker(child)
          : this.listMarker(child, prev, prevMarker)
        : null;
      let chunks = this.block(child, pos, childRecord, { adjacent, prev, prevChanged, marker });
      if (!chunks.length) return;
      if (prev) {
        const fence = prevRecord && !prevChanged ? missingFence(prevRecord, this.source) : null;
        if (fence) out.push(this.raw(fence + this.eol));
      }
      const sepStart = out.length;
      if (prev) {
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
        });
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
    const lines = splitLines(chunks.map((chunk) => this.materialize(chunk, true)).join(""));
    const width = /^ */.exec(lines[0] ?? "")?.[0].length ?? 0;
    if (width === 0) return chunks;
    const indent = new RegExp(`^ {0,${width}}`);
    return [this.raw(lines.map((line) => line.replace(indent, "")).join(""))];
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
    // An indented code block right after a list, a footnote or another indented code block
    // would join it.
    const indentedJoins =
      !!prev &&
      (LIST_TYPES.has(prev.type.name) ||
        (prev.type.name === "source_block" && prev.attrs.kind === "footnote") ||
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
        return this.list(node, pos, record, marker ?? ownMarker(node), !adjacent);
      case "table":
        return this.table(node, pos, record);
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
    inner.push(...this.children(node, pos + 1, record, { tight: false }));
    if (trail) inner.push(trail);
    if (!inner.length) inner.push(this.raw(this.eol));
    const style = (record && prefixAt(this.source, record, record.start)) || "> ";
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

  /** `moved`: the list is not where it was, so its tabs stand for other widths. */
  private list(
    node: Node,
    pos: number,
    record: BlockRecord | null,
    marker: string,
    moved: boolean,
  ): Chunk[] {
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
    node.forEach((item, offset, index) => {
      const itemPos = pos + 1 + offset;
      const itemRecord = this.claim(item, itemPos);
      const inPlace = record && itemRecord?.parent === record ? itemRecord : null;
      const chunks = this.item(item, itemPos, itemRecord, node.attrs.tight as boolean);
      const written =
        inPlace && firstLineOrigin(chunks[0]) === inPlace.start
          ? prefixAt(this.source, record as BlockRecord, inPlace.start)
          : null;
      const original = moved && written?.includes("\t") ? null : written;
      const originalNumber = written === null ? Number.NaN : Number.parseInt(written.trim(), 10);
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
      const style = { lead, spacing, col };
      let lines = this.itemLines(chunks, record, original, wanted, style);
      if (itemRecord && !inPlace && !this.itemReadsTheSame(lines, item)) {
        // Lines that were lazy where the item was are not once it moves: written again.
        this.whole.delete(itemRecord);
        const fresh = this.item(item, itemPos, null, node.attrs.tight as boolean);
        lines = this.itemLines(fresh, record, null, wanted, style);
      }
      out.push(...lines);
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
        ...this.lift(chunks, null, (line) => (line.trim() === "" ? "" : under)),
      ];
    }
    const indent = " ".repeat(width - absorbed);
    const indented = (line: string) => (line.trim() === "" ? "" : indent);
    const head = fits
      ? this.lift([first], list, () => prefix)
      : [{ kind: "text", text: prefix + firstText, level: null, line: -1 } as Chunk];
    const body = this.lift(rest, reuse ? list : null, indented);
    return [...head, ...body];
  }

  /** Chunks for a list item, at the level of the list it was parsed in. */
  private item(node: Node, pos: number, record: BlockRecord | null, tight: boolean): Chunk[] {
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
    inner.push(...this.children(node, pos + 1, record, { tight }));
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
    const settled = this.settle(body, frontmatter === null && this.join(head) === "");
    out += this.join([...head, ...settled, ...tail]);
    return lines.finalEol ? out : stripFinalEol(out);
  }

  /** `body` with the blocks that do not read back as the document rewritten (see `settle`). */
  private settle(body: Chunk[], atStart: boolean): Chunk[] {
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
      moved: this.moved,
    };
    const live = this.current();
    const rewritten = settle(blocks, {
      env: live.env,
      notes: live.env.footnotes ?? new Set(),
      eol: this.eol,
      atStart,
      verified: verifiedWindows(this.source, this.definitionsKey),
    });
    if (!rewritten.size) return body;
    const out: Chunk[] = [];
    groups.forEach((group, i) => {
      const replaced = rewritten.get(i);
      if (replaced === undefined) out.push(...body.slice(group.sepStart, end(i)));
      else out.push(this.raw(replaced));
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

/** Markdown for `doc`: original bytes for everything that did not change. */
export function serializeMarkdown(doc: Node, source: SourceMap): string {
  return new Writer(source).document(doc);
}

/** Markdown for a document that has no source (a new document, or a copied slice). */
export function toMarkdown(doc: Node): string {
  return serializeMarkdown(doc, parseMarkdown("").source);
}
