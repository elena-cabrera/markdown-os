import type { Mark, Node } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";
import { Transform } from "prosemirror-transform";
import { parseMarkdown, toMarkdown } from "../markdown/index.ts";
import { md } from "../markdown/md.ts";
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

/** What tells a bare link of `block` from the others: its text, address and character before. */
function describe(block: Node, { from, to, href }: Link): string {
  const text = (at: number) => block.textBetween(at, to, undefined, "\ufffc");
  return JSON.stringify([text(Math.max(0, from - 1)), text(from), href]);
}

/** Longest text that is written and read back to see which links it can hold. */
const CHECKED = 20_000;

/**
 * Those of `links`, new in the textblock `block` whose content starts at `start`, that reading
 * it back once written gives too: beside some characters the file has to escape an address or
 * write it `[text](url)`.
 */
function held(block: Node, start: number, links: Link[]): Link[] {
  if (!links.length || block.content.size > CHECKED) return [];
  const doc = schema.topNodeType.create(null, schema.nodes.paragraph.create(null, block.content));
  const reads = (some: Link[]) => {
    const tr = new Transform(doc);
    linkBare(
      tr,
      some.map((one) => ({ ...one, from: one.from - start + 1, to: one.to - start + 1 })),
    );
    const read = parseMarkdown(toMarkdown(tr.doc), { records: false }).doc.child(0);
    const found = read.isTextblock ? bareRuns(read, 0).map((one) => describe(read, one)) : [];
    return some.every((one) =>
      found.includes(describe(block, { ...one, from: one.from - start, to: one.to - start })),
    );
  };
  return reads(links) ? links : links.filter((one) => reads([one]));
}

/**
 * Make the bare address links of the words in `[start, stop)` of `segment` those the file can
 * hold, for a change of `[from, to)`. A new one only comes for an address the change is in:
 * typing beside an address unlinked by hand leaves it plain.
 */
function relinkWords(
  tr: Transaction,
  segment: Segment,
  runs: Link[],
  [start, stop]: [number, number],
  [from, to]: [number, number],
) {
  const wordsFrom = segment.from + start;
  const wordsTo = segment.from + stop;
  const current = runs.filter((one) => one.from < wordsTo && one.to > wordsFrom);
  const overlaps = (one: Link, a: number, b: number) =>
    a === b ? one.from <= a && a <= one.to : one.from < b && one.to > a;
  const found = addresses(segment.text.slice(start, stop), wordsFrom).filter(
    (one) => overlaps(one, from, to) || current.some((old) => overlaps(one, old.from, old.to)),
  );
  if (!found.length && !current.length) return;
  const ends = current.flatMap((one) => [one.from, one.to]);
  const bare = new Transform(tr.doc);
  if (ends.length) bare.removeMark(Math.min(...ends), Math.max(...ends), link);
  const $at = bare.doc.resolve(segment.from);
  const links = held($at.parent, $at.start(), found);
  if (sameLinks(links, current)) return;
  for (const step of bare.steps) tr.step(step);
  linkBare(tr, links);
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
    const runs = bareRuns(node, pos + 1);
    for (const segment of segments(node, pos + 1)) {
      const words = !link.isInSet(segment.marks) && wordsAround(segment, from, to);
      if (words) relinkWords(tr, segment, runs, words, [from, to]);
    }
    return false;
  });
}
