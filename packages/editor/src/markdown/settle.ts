import type { Node } from "prosemirror-model";
import { canonicalMarkdown, freeMarker } from "./canonical.ts";
import { LineIndex } from "./lines.ts";
import { findFrontmatter } from "./parse.ts";
import { expectedReading, firstMisread, readBlocks, writesNothing } from "./reading.ts";
import type { ParseEnv } from "./source.ts";

/** The top-level blocks as the serializer first wrote them. */
export interface WrittenBlocks {
  readonly count: number;
  node(i: number): Node;
  /** What goes before block `i`: the blank lines between it and the block above. */
  sep(i: number): string;
  /** The lines of block `i`, each with its line ending. */
  body(i: number): string;
  /** Block `i` is its original lines, unchanged. */
  verbatim(i: number): boolean;
  /** Block `i` follows the block it followed in the source (or is first, as it was), the same lines between. */
  anchored(i: number): boolean;
  /** Block `i` was the last top-level block of the source. */
  last(i: number): boolean;
  /** For a list, the marker it is written with. */
  marker(i: number): string | null;
  /** In order, the blocks that are not verbatim or not anchored: where reading starts. */
  readonly moved: readonly number[];
}

export interface SettleOptions {
  env: ParseEnv;
  notes: ReadonlySet<string>;
  eol: string;
  /** The document has no frontmatter, so one at the start of the text would take lines. */
  atStart: boolean;
  /** Windows already known to read right, with these definitions (see `verifiedWindows`). */
  verified: Set<string>;
}

/** Levels a block climbs: as first written, canonical, canonical plain text. */
const TOP = 2;

/**
 * Blocks that a blank line ends. After any other (a list item, a footnote, an open fence or
 * HTML block) what follows may read on from it: checking it means checking the next block too.
 */
const ENDS_AT_BLANK = new Set(["paragraph", "heading", "horizontal_rule", "table", "blockquote"]);

/** Index of the first of the sorted `values` at or after `from`, else `values.length`. */
function firstFrom(values: readonly number[], from: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((values[mid] as number) < from) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Reads back what the serializer wrote and rewrites what does not read as the document. Only
 * blocks not copied from the source with their neighbours are read, with the block after them:
 * a block copied after the block it followed, the same lines between, starts as it did. The
 * first block in a window that does not read right climbs a level, else the blocks next to it
 * do (up to the canonical style), else it climbs to plain text, until the window reads right.
 * Returns the new text (separator and block) of each block that climbed or follows one.
 */
export function settle(blocks: WrittenBlocks, options: SettleOptions): Map<number, string> {
  const { count } = blocks;
  const levels = new Map<number, number>();
  const texts = new Map<number, { body: string; marker: string | null }>();
  // Worked out only for the blocks that are read back.
  const expected = new Map<number, Node | null>();
  const expectedOf = (i: number): Node | null => {
    let reading = expected.get(i);
    if (reading === undefined) {
      reading = expectedReading(blocks.node(i), options.notes);
      expected.set(i, reading);
    }
    return reading;
  };
  const level = (i: number) => levels.get(i) ?? 0;
  const verbatim = (i: number) => level(i) === 0 && blocks.verbatim(i);
  /** The boundary before block `i` (or after the last) is as it was in the source. */
  const original = (i: number): boolean => {
    if (i === count) return verbatim(i - 1) && blocks.last(i - 1);
    return verbatim(i) && blocks.anchored(i) && (i === 0 || verbatim(i - 1));
  };
  const suspect = (i: number) => !verbatim(i) || !original(i) || !original(i + 1);
  const marker = (i: number) => texts.get(i)?.marker ?? blocks.marker(i);
  const sepOf = (i: number): string => {
    if (i === 0) return "";
    const climbed = level(i) !== 0 || level(i - 1) !== 0;
    // A block that climbed is apart from its neighbours by a blank line.
    if (!climbed) return blocks.sep(i);
    return level(i) !== 0 || blocks.sep(i) === "" ? options.eol : blocks.sep(i);
  };
  const bodyOf = (i: number) => texts.get(i)?.body ?? blocks.body(i);

  /** The nearest block before (`step` -1) or after (1) block `i` that writes anything. */
  const neighbour = (i: number, step: number): number => {
    let j = i + step;
    while (j >= 0 && j < count && writesNothing(blocks.node(j))) j += step;
    return j;
  };

  /** Takes block `i` a level up, to no higher than `top`. */
  const climb = (i: number, top: number): boolean => {
    if (i < 0 || i >= count || level(i) >= top) return false;
    const next = level(i) + 1;
    levels.set(i, next);
    const node = blocks.node(i);
    const avoid = [neighbour(i, -1), neighbour(i, 1)]
      .filter((j) => j >= 0 && j < count && blocks.node(j).type === node.type)
      .map(marker);
    const listMarker = node.type.name.endsWith("_list") ? freeMarker(node, avoid) : null;
    const written = canonicalMarkdown(node, listMarker, { ...options, plain: next === TOP });
    // What it had to give up is not expected back.
    expected.set(i, expectedReading(written.node, options.notes));
    const { markdown } = written;
    const body = markdown === null ? "" : `${markdown.split("\n").join(options.eol)}${options.eol}`;
    texts.set(i, { body, marker: listMarker });
    return true;
  };

  /** Whether the text opens with a frontmatter, which no window can see the end of. */
  const opensFrontmatter = (): boolean => {
    if (!options.atStart || !count || !/^---[ \t]*(?:[\r\n]|$)/.test(bodyOf(0))) return false;
    let text = bodyOf(0);
    for (let i = 1; i < count; i++) text += sepOf(i) + bodyOf(i);
    return findFrontmatter(new LineIndex(text, false)) !== null;
  };

  /** First block of `[from, to]` that does not read as expected, or -1. */
  const misread = (from: number, to: number): number => {
    let text = bodyOf(from);
    for (let i = from + 1; i <= to; i++) text += sepOf(i) + bodyOf(i);
    let key = text;
    for (let i = from; i <= to; i++) key = `${identity(blocks.node(i))},${key}`;
    if (options.verified.has(key)) return -1;
    const wanted: Node[] = [];
    const owners: number[] = [];
    for (let i = from; i <= to; i++) {
      const reading = expectedOf(i);
      if (!reading) continue;
      wanted.push(reading);
      owners.push(i);
    }
    const bad = firstMisread(readBlocks(text, options.env), wanted);
    if (bad < 0) options.verified.add(key);
    return bad < 0 ? -1 : (owners[bad] ?? to);
  };

  /**
   * Climbs block `j`, the author's lines next to block `bad`, only if that makes `bad` read
   * right: else they stay as they were.
   */
  const helps = (j: number, from: number, to: number, bad: number): boolean => {
    const before = { level: levels.get(j), text: texts.get(j), reading: expected.get(j) };
    if (!climb(j, 1)) return false;
    const now = misread(Math.min(from, j), Math.max(to, j));
    if (now < 0 || now > bad) return true;
    const restore = <T>(map: Map<number, T>, value: T | undefined) =>
      value === undefined ? map.delete(j) : map.set(j, value);
    restore(levels, before.level);
    restore(texts, before.text);
    restore(expected, before.reading);
    return false;
  };

  // Blocks next to one that moved may be suspect too, as may be the last one.
  const starts = blocks.moved.flatMap((i) => (i > 0 ? [i - 1, i] : [i]));
  if (count) starts.push(count - 1);
  starts.sort((a, b) => a - b);
  /** The first block from `i` on that may be suspect. */
  const nextStart = (i: number) => Math.max(i, starts[firstFrom(starts, i)] ?? count);

  // A rule opening the text, with a `---` line anywhere below, would turn into a frontmatter.
  if (opensFrontmatter()) climb(0, 1);
  let i = nextStart(0);
  while (i < count) {
    if (!suspect(i)) {
      i = nextStart(i + 1);
      continue;
    }
    const from = i;
    let to = i;
    while (to + 1 < count && suspect(to + 1)) to++;
    if (to + 1 < count && !(ENDS_AT_BLANK.has(blocks.node(to).type.name) && sepOf(to + 1) !== ""))
      to++;
    const bad = misread(from, to);
    if (bad < 0) {
      i = nextStart(to + 1);
      continue;
    }
    // Blocks written again go first: rewriting them changes fewer of the author's lines.
    const near = [bad, neighbour(bad, 1), neighbour(bad, -1)].filter((j) => j >= 0 && j < count);
    const order = [...near.filter((j) => !verbatim(j)), ...near.filter((j) => verbatim(j))];
    const climbed =
      order.some((j) => (j === bad || !verbatim(j) ? climb(j, 1) : helps(j, from, to, bad))) ||
      climb(bad, TOP);
    if (!climbed) {
      i = nextStart(to + 1);
      continue;
    }
    // What climbed may have made the blocks before it suspect: look again from there.
    i = Math.max(0, Math.min(from, bad) - 1);
    while (i > 0 && suspect(i - 1)) i--;
  }
  const out = new Map<number, string>();
  for (const climbed of levels.keys()) {
    for (const j of [climbed, climbed + 1]) {
      if (j < count && !out.has(j)) out.set(j, sepOf(j) + bodyOf(j));
    }
  }
  return out;
}

const ids = new WeakMap<Node, number>();
let nextId = 1;

/** A number for each block object, which stays the same block while the document keeps it. */
function identity(node: Node): number {
  let id = ids.get(node);
  if (id === undefined) {
    id = nextId++;
    ids.set(node, id);
  }
  return id;
}

const checked = new WeakMap<object, { key: string; windows: Set<string> }>();
const REMEMBERED = 4096;

/**
 * Windows known to read right for a source, while its definitions stay those of `key`: the
 * same blocks written the same way are not read again.
 */
export function verifiedWindows(source: object, key: string): Set<string> {
  let entry = checked.get(source);
  if (!entry || entry.key !== key || entry.windows.size > REMEMBERED) {
    entry = { key, windows: new Set() };
    checked.set(source, entry);
  }
  return entry.windows;
}
