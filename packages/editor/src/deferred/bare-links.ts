import { Fragment, type Mark, type Node } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";
import type { Transform } from "prosemirror-transform";
import { parseMarkdown, toMarkdown } from "../markdown/index.ts";
import { md } from "../markdown/md.ts";
import { BREAKS_ADDRESS } from "../markdown/output.ts";
import { schema } from "../schema.ts";

const { link, literal } = schema.marks;

interface Link {
  from: number;
  to: number;
  href: string;
}

/** A run of text that reading takes as one piece: adjacent text with the same formatting. */
interface Segment {
  from: number;
  text: string;
  /** Its marks other than bare links. */
  marks: readonly Mark[];
}

const isBare = (mark: Mark) => mark.type === link && mark.attrs.kind === "bare";

/** The segments of the textblock whose content starts at `start`. */
function segments(block: Node, start: number): Segment[] {
  const found: Segment[] = [];
  let current: Segment | null = null;
  let pos = start;
  for (let i = 0; i < block.childCount; i++) {
    const child = block.child(i);
    const at = pos;
    pos += child.nodeSize;
    if (!child.isText || literal.isInSet(child.marks)) {
      current = null;
      continue;
    }
    const marks = child.marks.filter((mark) => !isBare(mark));
    if (!current || !sameMarks(current.marks, marks)) {
      current = { from: at, text: "", marks };
      found.push(current);
    }
    current.text += child.text;
  }
  return found;
}

/** The bare links of the textblock whose content starts at `start`, each whole. */
function bareRuns(block: Node, start: number): Link[] {
  const found: Link[] = [];
  block.forEach((child, offset) => {
    const bare = child.marks.find(isBare);
    if (!bare) return;
    const [from, to] = [start + offset, start + offset + child.nodeSize];
    const last = found.at(-1);
    if (last?.to === from && last.href === bare.attrs.href) last.to = to;
    else found.push({ from, to, href: bare.attrs.href });
  });
  return found;
}

function sameMarks(a: readonly Mark[], b: readonly Mark[]): boolean {
  return a.length === b.length && a.every((mark, i) => mark.eq(b[i] as Mark));
}

/** `[from, to)` widened to the whole words of `segment` it touches, or null when it touches none. */
function wordsAround(segment: Segment, from: number, to: number): [number, number] | null {
  const end = segment.from + segment.text.length;
  if (to < segment.from || from > end) return null;
  let start = Math.max(from, segment.from) - segment.from;
  let stop = Math.min(to, end) - segment.from;
  while (start > 0 && !/\s/.test(segment.text[start - 1] as string)) start--;
  while (stop < segment.text.length && !/\s/.test(segment.text[stop] as string)) stop++;
  while (start < stop && /\s/.test(segment.text[start] as string)) start++;
  while (stop > start && /\s/.test(segment.text[stop - 1] as string)) stop--;
  return start < stop ? [start, stop] : null;
}

function sameLinks(a: Link[], b: Link[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => x.from === b[i]?.from && x.to === b[i]?.to && x.href === b[i]?.href)
  );
}

/** The addresses the parser would link in `words`, which start at `at`. */
function addresses(words: string, at: number): Link[] {
  return (md.linkify.match(words) ?? []).map(({ index, raw, url }) => {
    // It leaves out of an address with `://` the `*` that could close emphasis.
    const extra = raw.includes("://") ? (/\*+$/.exec(raw)?.[0].length ?? 0) : 0;
    const from = at + index;
    return { from, to: from + raw.length - extra, href: url.slice(0, url.length - extra) };
  });
}

function linkBare(tr: Transform, links: Link[]) {
  for (const { from, to, href } of links) tr.addMark(from, to, link.create({ href, kind: "bare" }));
}

/** `block` with the bare links `links` too (or, with `drop`, without them), made in one pass. */
function marked(block: Node, links: Link[], drop = false): Node {
  const sorted = [...links].sort((a, b) => a.from - b.from);
  const children: Node[] = [];
  let i = 0;
  block.forEach((child, offset) => {
    const end = offset + child.nodeSize;
    for (let at = offset; at < end; ) {
      while ((sorted[i]?.to ?? end) <= at) i++;
      const next = sorted[i];
      const inside = !!next && next.from <= at;
      const stop = child.isText && next ? Math.min(end, inside ? next.to : next.from) : end;
      const piece = child.isText ? child.cut(at - offset, stop - offset) : child;
      const marks = drop
        ? link.removeFromSet(piece.marks)
        : link.create({ href: next?.href, kind: "bare" }).addToSet(piece.marks);
      children.push(inside ? piece.mark(marks) : piece);
      at = stop;
    }
  });
  return block.copy(Fragment.fromArray(children));
}

/** What tells a bare link of `block` from the others: its text, address and character before. */
function describer(block: Node): (one: Link) => string {
  // Each inline node that is not text is one character, so places in it are places in `block`.
  const text = block.textBetween(0, block.content.size, undefined, "\ufffc");
  return ({ from, to, href }) =>
    JSON.stringify([text.slice(Math.max(0, from - 1), to), text.slice(from, to), href]);
}

const BREAKS = new RegExp(BREAKS_ADDRESS, "g");
/** An HTML tag that opens or closes a link, which markdown-it links nothing inside of. */
const ANCHOR = /^<\/?a[\s>]/i;

/**
 * Where `block` can be cut into parts: whitespace in text without marks, which no address,
 * markup nor run of text reaches across, so each part reads alone as it does in `block` (unless
 * all of `block` needs more escapes, see `checkedInline`). Nowhere when it holds an HTML anchor,
 * whose inside reaches across anything.
 */
function cuts(block: Node): number[] {
  const found: number[] = [];
  let anchor = false;
  block.forEach((child, at) => {
    if (child.type.name === "html_inline") anchor ||= ANCHOR.test(child.attrs.html);
    if (!child.isText || child.marks.length) return;
    for (const { index } of (child.text as string).matchAll(BREAKS)) found.push(at + index);
  });
  return anchor ? [] : found;
}

/** The index of the first of the ascending `places` at or after `at`. */
function firstFrom(places: number[], at: number): number {
  let [low, high] = [0, places.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((places[mid] as number) < at) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** The part of `block`, cut at `cuts`, around `[from, to)`. */
function around(block: Node, cuts: number[], from: number, to: number): [number, number] {
  const before = cuts[firstFrom(cuts, from) - 1];
  const after = cuts[firstFrom(cuts, to)];
  return [before === undefined ? 0 : before + 1, after ?? block.content.size];
}

/**
 * `[from, to)` of `block` as a paragraph, after a letter and the whitespace `block` has before
 * it and before the whitespace and a letter it has after, so that it reads as it does there.
 */
function part(block: Node, from: number, to: number): { paragraph: Node; shift: number } {
  const before = from > 0 ? `x${block.textBetween(from - 1, from)}` : "";
  const after = to < block.content.size ? `${block.textBetween(to, to + 1)}x` : "";
  const content = block.cut(from, to).content;
  const paragraph = schema.nodes.paragraph.create(null, [
    ...(before ? [schema.text(before)] : []),
    ...content.content,
    ...(after ? [schema.text(after)] : []),
  ]);
  return { paragraph, shift: before.length - from };
}

/** Whether reading `paragraph` back, once written with the bare links `links`, gives them all. */
function reads(paragraph: Node, links: Link[]): boolean {
  const written = toMarkdown(schema.topNodeType.create(null, marked(paragraph, links)));
  const read = parseMarkdown(written, { records: false }).doc.child(0);
  const found = new Set(read.isTextblock ? bareRuns(read, 0).map(describer(read)) : []);
  return links.map(describer(paragraph)).every((one) => found.has(one));
}

/**
 * Those of `links`, new in the textblock `block` whose content starts at `start`, that reading
 * it back once written gives too: beside some characters the file has to escape an address or
 * write it `[text](url)`. Each is read with the words around it.
 */
function held(block: Node, start: number, links: Link[]): Link[] {
  const places = cuts(block);
  const parts = new Map<string, Link[]>();
  for (const one of links) {
    const key = around(block, places, one.from - start, one.to - start).join(" ");
    const some = parts.get(key);
    if (some) some.push(one);
    else parts.set(key, [one]);
  }
  const kept = new Set<Link>();
  for (const [key, some] of parts) {
    const [from, to] = key.split(" ").map(Number) as [number, number];
    const { paragraph, shift } = part(block, from, to);
    const moved = (one: Link) => ({
      ...one,
      from: one.from - start + shift,
      to: one.to - start + shift,
    });
    const all = reads(paragraph, some.map(moved));
    for (const one of some) if (all || reads(paragraph, [moved(one)])) kept.add(one);
  }
  return links.filter((one) => kept.has(one));
}

/**
 * The bare address links the words touching `[from, to)` of `segment` should have, and those
 * they have, of `runs`. A new one only comes for an address the change is in: typing beside an
 * address unlinked by hand leaves it plain.
 */
function wordLinks(segment: Segment, runs: Link[], [from, to]: [number, number]) {
  const words = !link.isInSet(segment.marks) && wordsAround(segment, from, to);
  if (!words) return { found: [], current: [] };
  const wordsFrom = segment.from + words[0];
  const wordsTo = segment.from + words[1];
  const current = runs.filter((one) => one.from < wordsTo && one.to > wordsFrom);
  const overlaps = (one: Link, a: number, b: number) =>
    a === b ? one.from <= a && a <= one.to : one.from < b && one.to > a;
  const found = addresses(segment.text.slice(...words), wordsFrom).filter(
    (one) => overlaps(one, from, to) || current.some((old) => overlaps(one, old.from, old.to)),
  );
  return { found, current };
}

/** Make the bare links of the words of `block` touching `[from, to)` those the file can hold. */
function relinkBlock(tr: Transaction, block: Node, start: number, range: [number, number]) {
  const runs = bareRuns(block, start);
  const found: Link[] = [];
  const current = new Set<Link>();
  for (const segment of segments(block, start)) {
    const words = wordLinks(segment, runs, range);
    found.push(...words.found);
    for (const one of words.current) current.add(one);
  }
  if (!found.length && !current.size) return;
  const shifted = (one: Link) => ({ ...one, from: one.from - start, to: one.to - start });
  const links = held(marked(block, [...current].map(shifted), true), start, found);
  if (sameLinks(links, [...current])) return;
  const key = ({ from, to, href }: Link) => `${from} ${to} ${href}`;
  const [had, has] = [new Set([...current].map(key)), new Set(links.map(key))];
  for (const one of current) if (!has.has(key(one))) tr.removeMark(one.from, one.to, link);
  linkBare(
    tr,
    links.filter((one) => !had.has(key(one))),
  );
}

/**
 * Give the words touching `[from, to)` of `tr.doc` the bare address links that reading them
 * gives (`https://`, `www.`, e-mail), never in code nor inside another link. Positions do not
 * move.
 */
export function relinkBareAddresses(tr: Transaction, from: number, to: number) {
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code || !node.type.allowsMarkType(link)) return false;
    relinkBlock(tr, node, pos + 1, [from, to]);
    return false;
  });
}
