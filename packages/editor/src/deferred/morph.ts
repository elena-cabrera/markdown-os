import { Fragment, Mark, type Node, Slice } from "prosemirror-model";
import { ReplaceStep, type Transform } from "prosemirror-transform";
import type { SourceMap } from "../markdown/index.ts";
import { type Bindings, equalIgnoringSids, pairBlocks } from "../markdown/patch.ts";
import { diff, type Hunk } from "./diff.ts";

/** Above this many candidate pairs, the changed children of a block are replaced, not matched. */
const MATCH_LIMIT = 2500;

type Pair = [old: number, next: number];

/**
 * Whether `a` can become `b` in place, so what is inside it keeps its positions: the same type,
 * or one that holds the same content (a paragraph and a heading, two kinds of list).
 */
function morphable(a: Node, b: Node): boolean {
  if (a.isLeaf || b.isLeaf) return false;
  return a.type === b.type || a.type.spec.content === b.type.spec.content;
}

/** Characters `a` and `b` share at their start and at their end. */
function likeness(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a[start] === b[start]) start++;
  let end = 0;
  while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return start + end;
}

/**
 * Which old children become which new ones, in order: equal ones at both ends, and in between
 * each old child the most alike of the new ones after the last pair.
 */
function matchChildren(a: Fragment, b: Fragment): Pair[] {
  const head: Pair[] = [];
  let start = 0;
  while (
    start < a.childCount &&
    start < b.childCount &&
    equalIgnoringSids(a.child(start), b.child(start))
  ) {
    head.push([start, start]);
    start++;
  }
  const tail: Pair[] = [];
  let endA = a.childCount;
  let endB = b.childCount;
  while (endA > start && endB > start && equalIgnoringSids(a.child(endA - 1), b.child(endB - 1)))
    tail.unshift([--endA, --endB]);
  if ((endA - start) * (endB - start) > MATCH_LIMIT) return [...head, ...tail];
  const texts = (fragment: Fragment, from: number, to: number) =>
    Array.from({ length: to - from }, (_, i) => fragment.child(from + i).textContent);
  const oldTexts = texts(a, start, endA);
  const newTexts = texts(b, start, endB);
  const middle: Pair[] = [];
  let next = start;
  for (let i = start; i < endA && next < endB; i++) {
    let best = -1;
    let bestScore = -1;
    for (let j = next; j < endB; j++) {
      if (!morphable(a.child(i), b.child(j))) continue;
      const score = likeness(oldTexts[i - start] as string, newTexts[j - start] as string);
      if (score > bestScore) [best, bestScore] = [j, score];
    }
    if (best < 0) continue;
    middle.push([i, best]);
    next = best + 1;
  }
  return [...head, ...middle, ...tail];
}

function replace(tr: Transform, from: number, to: number, content: Fragment): boolean {
  return !tr.maybeStep(new ReplaceStep(from, to, new Slice(content, 0, 0))).failed;
}

/** Above this many inserted and deleted positions, the changed inline span is replaced whole. */
const MAX_EDITS = 200;

/**
 * Each position of inline content: a character, without its marks (`copyMarks` gives the text
 * its new ones), or a leaf. Null when the content holds an inline node with content.
 */
function units(content: Fragment): string[] | null {
  const found: string[] = [];
  let flat = true;
  content.forEach((child) => {
    if (child.isText) {
      const text = child.text as string;
      for (let i = 0; i < text.length; i++) found.push(text[i] as string);
    } else if (child.isLeaf) found.push(`\u0001${JSON.stringify(child.toJSON())}`);
    else flat = false;
  });
  return flat ? found : null;
}

/** Give the text of `content`, which now starts at `start` in `tr.doc`, the marks it has there. */
function copyMarks(tr: Transform, start: number, content: Fragment) {
  content.forEach((child, offset) => {
    if (!child.isText) return;
    const from = start + offset;
    const to = from + child.nodeSize;
    let same = true;
    tr.doc.nodesBetween(from, to, (node) => {
      if (node.isText && !Mark.sameSet(node.marks, child.marks)) same = false;
    });
    if (same) return;
    tr.removeMark(from, to, null);
    for (const mark of child.marks) tr.addMark(from, to, mark);
  });
}

/**
 * Replace only the inline content that differs, each changed run on its own, so the text
 * around and between the changes keeps its positions. A run is inserted before the old one is
 * deleted: a range of the history that was exactly the old run then maps to nothing, rather
 * than to new text an undo would delete.
 */
function morphInline(tr: Transform, start: number, a: Fragment, b: Fragment): boolean {
  const from = a.findDiffStart(b);
  if (from === null) return true;
  let { a: endA, b: endB } = a.findDiffEnd(b) ?? { a: a.size, b: b.size };
  if (endA < from) [endB, endA] = [endB + from - endA, from];
  if (endB < from) [endA, endB] = [endA + from - endB, from];
  const oldPart = units(a.cut(from, endA));
  const newPart = units(b.cut(from, endB));
  const hunks = (oldPart && newPart && diff(oldPart, newPart, MAX_EDITS)) ?? [
    [0, endA - from, 0, endB - from],
  ];
  for (let i = hunks.length - 1; i >= 0; i--) {
    const [oldFrom, oldTo, newFrom, newTo] = hunks[i] as Hunk;
    const content = b.cut(from + newFrom, from + newTo);
    const at = start + from + oldFrom;
    if (content.size && !replace(tr, at, at, content)) return false;
    const end = start + from + oldTo + content.size;
    if (oldTo > oldFrom && !replace(tr, at + content.size, end, Fragment.empty)) return false;
  }
  copyMarks(tr, start + from, b.cut(from, endB));
  return true;
}

/** A transform and the blocks it keeps, to bind to the records of the new text they stand for. */
export interface Morph {
  tr: Transform;
  source: SourceMap;
  bindings: Bindings;
}

/** Whether the parent of the node at `pos` takes a `b` in its place. */
function fits(tr: Transform, pos: number, a: Node, b: Node): boolean {
  if (a.type === b.type) return true;
  const $pos = tr.doc.resolve(pos);
  return $pos.parent.canReplaceWith($pos.index(), $pos.index() + 1, b.type);
}

function morphNode(m: Morph, pos: number, a: Node, b: Node): boolean {
  const { tr } = m;
  if (a.eq(b) || (equalIgnoringSids(a, b) && pairBlocks(a, b, m.source, m.bindings))) return true;
  if (!morphable(a, b) || !fits(tr, pos, a, b))
    return replace(tr, pos, pos + a.nodeSize, Fragment.from(b));
  const inner = a.isTextblock
    ? morphInline(tr, pos + 1, a.content, b.content)
    : morphContent(m, pos + 1, a.content, b.content);
  if (!inner) return false;
  if (a.type !== b.type) tr.setNodeMarkup(pos, b.type, b.attrs);
  else
    for (const [name, value] of Object.entries(b.attrs))
      if (JSON.stringify(a.attrs[name]) !== JSON.stringify(value))
        tr.setNodeAttribute(pos, name, value);
  return true;
}

/**
 * Turn the children `a`, which start at `start` in `tr.doc`, into `b`, changing as little as
 * differs, last to first so that the positions still to visit do not move. Blocks equal but for
 * their ids keep them, and are added to `bindings`. False when a step could not be made.
 */
export function morphContent(m: Morph, start: number, a: Fragment, b: Fragment): boolean {
  const { tr } = m;
  const oldAt = offsets(a, start);
  const newAt = offsets(b, 0);
  let i = a.childCount;
  let j = b.childCount;
  const pairs = matchChildren(a, b);
  for (let k = pairs.length; k >= 0; k--) {
    const [pi, pj] = pairs[k - 1] ?? [-1, -1];
    const gap = pi + 1 < i || pj + 1 < j;
    if (gap && !replace(tr, oldAt(pi + 1), oldAt(i), b.cut(newAt(pj + 1), newAt(j)))) return false;
    if (k > 0 && !morphNode(m, oldAt(pi), a.child(pi), b.child(pj))) return false;
    i = pi;
    j = pj;
  }
  return true;
}

/** Where each child of `fragment` starts, from `start`; index `childCount` gives its end. */
function offsets(fragment: Fragment, start: number): (index: number) => number {
  const at: number[] = [];
  fragment.forEach((_child, offset) => {
    at.push(start + offset);
  });
  at.push(start + fragment.size);
  return (index) => at[index] as number;
}
