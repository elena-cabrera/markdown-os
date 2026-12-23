import type { Node } from "prosemirror-model";
import { canonicalMarkdown, freeMarker } from "./canonical.ts";
import { LineIndex, stripFinalEol } from "./lines.ts";
import { FRONTMATTER_CLOSE, findFrontmatter } from "./parse.ts";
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
  /** For a loose list, the list as first written with a blank line between any two items; else null. */
  apart(i: number): string | null;
  /** In order, the blocks that are not verbatim or not anchored: where reading starts. */
  readonly moved: readonly number[];
}

export interface SettleOptions {
  env: ParseEnv;
  notes: ReadonlySet<string>;
  eol: string;
  /** The document has no frontmatter, so one at the start of the text would take lines. */
  atStart: boolean;
  /** The file opens with a byte order mark, written before the first block. */
  bom: boolean;
  /** The source had no frontmatter either: none of its lines under its first one closes one. */
  sourceUnframed: boolean;
  /** Windows already known to read right, with these definitions (see `verifiedWindows`). */
  verified: VerifiedWindows;
  /** What the text ends with after the last block: the source's lines after its last block. */
  tail: string;
  /** The text keeps the line ending of its last line (else it is taken off). */
  finalEol: boolean;
}

/**
 * Levels a block climbs: as first written, a loose list with its items apart, canonical style,
 * canonical plain text.
 */
const APART = 1;
const CANONICAL = 2;
const TOP = 3;

/**
 * Blocks that a blank line ends. After any other (a list item, a footnote, an open fence or
 * HTML block) what follows may read on from it: checking it means checking the next block too.
 */
const ENDS_AT_BLANK = new Set(["paragraph", "heading", "horizontal_rule", "table", "blockquote"]);

function refill<K, V>(map: Map<K, V>, from: ReadonlyMap<K, V>): void {
  map.clear();
  for (const [key, value] of from) map.set(key, value);
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, k) => from + k);
}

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
 * do (up to the canonical style), else it climbs to plain text, until the window reads right
 * or nothing is left to climb (then the window is kept as it is, see `index.ts`). Returns the
 * new text (separator and block) of each block that climbed or follows one.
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
    const climbed = level(i) >= CANONICAL || level(i - 1) >= CANONICAL;
    // A block in the canonical style is apart from its neighbours by a blank line.
    if (!climbed) return blocks.sep(i);
    return level(i) >= CANONICAL || blocks.sep(i) === "" ? options.eol : blocks.sep(i);
  };
  const bodyOf = (i: number) => texts.get(i)?.body ?? blocks.body(i);

  /** The nearest block before (`step` -1) or after (1) block `i` that writes anything. */
  const neighbour = (i: number, step: number): number => {
    let j = i + step;
    while (j >= 0 && j < count && writesNothing(blocks.node(j))) j += step;
    return j;
  };

  /**
   * The block whose lines would close a frontmatter that the text opens, whose end no window may
   * reach, or -1 when it opens none. Block 0 when it is not the author's rule where it was.
   */
  const frontmatterCloser = (): number => {
    if (!options.atStart || !count || !/^\uFEFF?---[ \t]*(?:[\r\n]|$)/.test(bodyOf(0))) return -1;
    // Lines of the author's under the rule that opened their file closed no frontmatter: only
    // lines written anew or moved (out of a list, without their indentation) can, unless that
    // rule is not where it was.
    if (options.sourceUnframed && verbatim(0) && blocks.anchored(0)) {
      for (let i = 1; i < count; i++) {
        const asWritten = verbatim(i) && blocks.anchored(i);
        if (!asWritten && FRONTMATTER_CLOSE.test(bodyOf(i))) return i;
      }
      return -1;
    }
    let text = bodyOf(0);
    for (let i = 1; i < count; i++) text += sepOf(i) + bodyOf(i);
    return findFrontmatter(new LineIndex(text, text.startsWith("\uFEFF"))) === null ? -1 : 0;
  };

  /** What has climbed so far, to go back to when climbing more did not help. */
  const snapshot = (): (() => void) => {
    const saved = [new Map(levels), new Map(texts), new Map(expected)] as const;
    return () => {
      refill(levels, saved[0]);
      refill(texts, saved[1]);
      refill(expected, saved[2]);
    };
  };

  /**
   * Keeps the text from opening a frontmatter: the block written anew whose line would close it
   * climbs, if that is enough (`***` for a new `---`), else the rule opening the text does.
   */
  const avoidFrontmatter = (): void => {
    const closer = frontmatterCloser();
    if (closer < 0) return;
    if (closer > 0 && level(closer) < CANONICAL) {
      const restore = snapshot();
      write(closer, CANONICAL);
      if (frontmatterCloser() < 0) return;
      restore();
    }
    if (level(0) === 0) climb(0, CANONICAL);
  };

  /**
   * Takes block `i` a level up, to no higher than `top`, and keeps a `---` or `...` line it now
   * holds from closing a frontmatter (see `avoidFrontmatter`).
   */
  const climb = (i: number, top: number): boolean => {
    if (level(i) >= top) return false;
    const apart = level(i) < APART ? blocks.apart(i) : null;
    if (apart !== null) {
      levels.set(i, APART);
      texts.set(i, { body: apart, marker: blocks.marker(i) });
      return true;
    }
    write(i, Math.max(level(i) + 1, CANONICAL));
    if (i !== 0) avoidFrontmatter();
    return true;
  };

  /**
   * Writes block `i` in the canonical style (plain text at the top level). A list takes a marker
   * its neighbours do not have; when there is none, the list after it, if written anew too,
   * changes its own.
   */
  const write = (i: number, at: number): void => {
    levels.set(i, at);
    const node = blocks.node(i);
    const sameType = (j: number) => j >= 0 && j < count && blocks.node(j).type === node.type;
    const after = neighbour(i, 1);
    const avoid = [neighbour(i, -1), after].filter(sameType).map(marker);
    const listMarker = node.type.name.endsWith("_list") ? freeMarker(node, avoid) : null;
    const written = canonicalMarkdown(node, listMarker, { ...options, plain: at === TOP });
    // What it had to give up is not expected back.
    expected.set(i, expectedReading(written.node, options.notes));
    const { markdown } = written;
    const body = markdown === null ? "" : `${markdown.split("\n").join(options.eol)}${options.eol}`;
    texts.set(i, { body, marker: listMarker });
    if (listMarker && sameType(after) && level(after) >= CANONICAL && marker(after) === listMarker)
      write(after, level(after));
  };

  /** First block of `[from, to]` that does not read as expected, or -1. */
  const misread = (from: number, to: number): number => {
    let text = bodyOf(from);
    for (let i = from + 1; i <= to; i++) text += sepOf(i) + bodyOf(i);
    // The last window ends the file: an open fence or HTML block there takes its last lines.
    if (to === count - 1) {
      text += options.tail;
      if (!options.finalEol) text = stripFinalEol(text);
    }
    // The first window opens the file: a byte order mark or a frontmatter there takes lines.
    const opensFile = options.atStart && from === 0;
    if (opensFile && options.bom) text = `\uFEFF${text}`;
    let key = `${opensFile},${text}`;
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
    const bad = firstMisread(readBlocks(text, options.env, opensFile), wanted);
    if (bad < 0) options.verified.add(key);
    return bad < 0 ? -1 : (owners[bad] ?? to);
  };

  /**
   * Climbs block `j`, the author's lines next to block `bad`, as far as the canonical style and
   * only if that makes `bad` read right: else they stay as they were.
   */
  const helps = (j: number, from: number, to: number, bad: number): boolean => {
    const restore = snapshot();
    while (climb(j, CANONICAL)) {
      const now = misread(Math.min(from, j), Math.max(to, j));
      if (now < 0 || now > bad) return true;
    }
    restore();
    return false;
  };

  // Blocks next to one that moved may be suspect too, as may be the last one.
  const starts = blocks.moved.flatMap((i) => (i > 0 ? [i - 1, i] : [i]));
  if (count) starts.push(count - 1);
  starts.sort((a, b) => a - b);
  /** The first block from `i` on that may be suspect. */
  const nextStart = (i: number) => Math.max(i, starts[firstFrom(starts, i)] ?? count);

  avoidFrontmatter();
  let i = nextStart(0);
  while (i < count) {
    if (!suspect(i)) {
      i = nextStart(i + 1);
      continue;
    }
    // A block right under another, no blank line between, may only read as itself after it (a
    // paragraph under a definition, display math opened in a paragraph above): read from there.
    let from = i;
    while (from > 0 && sepOf(from) === "") from--;
    let to = i;
    while (to + 1 < count && suspect(to + 1)) to++;
    if (to + 1 < count && !(ENDS_AT_BLANK.has(blocks.node(to).type.name) && sepOf(to + 1) !== ""))
      to++;
    const bad = misread(from, to);
    if (bad < 0) {
      i = nextStart(to + 1);
      continue;
    }
    // Blocks written again go first, those next to the misread one, then the rest of the window:
    // rewriting them changes fewer of the author's lines. Then the author's lines that moved,
    // whose new place may be what changed the reading, and last those that stayed.
    const near = [bad, neighbour(bad, 1), neighbour(bad, -1)].filter((j) => j >= 0 && j < count);
    const candidates = [...near, ...range(from, to)];
    const rewritten = candidates.filter((j) => !verbatim(j));
    const moved = candidates.filter((j) => verbatim(j) && !blocks.anchored(j) && j !== bad);
    const order = [...new Set([...rewritten, ...moved, ...near.filter((j) => verbatim(j))])];
    const climbed =
      order.some((j) =>
        j === bad || !verbatim(j) ? climb(j, CANONICAL) : helps(j, from, to, bad),
      ) || climb(bad, TOP);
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

/** Characters of window text remembered for a source: about 8 MB. */
const REMEMBERED = 4_000_000;

/** Window texts known to read right, all forgotten at once when they grow past `REMEMBERED`. */
export class VerifiedWindows {
  private readonly texts = new Set<string>();
  private chars = 0;

  has(text: string): boolean {
    return this.texts.has(text);
  }

  add(text: string): void {
    if (this.chars + text.length > REMEMBERED) {
      this.texts.clear();
      this.chars = 0;
    }
    this.texts.add(text);
    this.chars += text.length;
  }
}

const checked = new WeakMap<object, { key: string; windows: VerifiedWindows }>();

/**
 * Windows known to read right for a source, while its definitions stay those of `key`: the
 * same blocks written the same way are not read again.
 */
export function verifiedWindows(source: object, key: string): VerifiedWindows {
  let entry = checked.get(source);
  if (!entry || entry.key !== key) {
    entry = { key, windows: new VerifiedWindows() };
    checked.set(source, entry);
  }
  return entry.windows;
}
