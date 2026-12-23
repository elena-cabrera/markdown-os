import type { Fragment, Node } from "prosemirror-model";
import { Selection, TextSelection, type Transaction } from "prosemirror-state";
import { Transform } from "prosemirror-transform";
import type { SourceMap } from "../markdown/index.ts";
import { bindBlocks, equalIgnoringSids } from "../markdown/patch.ts";
import { type Morph, morphContent } from "./morph.ts";

/** Stands for an inline leaf, a line break too, so offsets in the text are positions. */
const LEAF = "\ufffc";

function blockText(block: Node): string {
  return block.textBetween(0, block.content.size, undefined, LEAF);
}

/** Up to this many characters on each side of the caret find its place in moved text. */
const CONTEXT = 16;

/** The text on each side of `pos` in its textblock. */
function sides(doc: Node, pos: number): [left: string, right: string] {
  const $pos = doc.resolve(pos);
  const text = blockText($pos.parent);
  const offset = $pos.parentOffset;
  return [text.slice(Math.max(0, offset - CONTEXT), offset), text.slice(offset, offset + CONTEXT)];
}

type Needle = [text: string, caret: number];

/**
 * Where the first of `needles` found in a textblock of `[from, to)` of `doc` puts the caret.
 * With `once`, null when that needle is found more than once.
 */
function textAt(doc: Node, from: number, to: number, needles: Needle[], once = false) {
  for (const [needle, caret] of needles) {
    if (!needle) continue;
    const found: number[] = [];
    doc.nodesBetween(from, to, (node, at) => {
      if (found.length > (once ? 1 : 0)) return false;
      if (!node.isTextblock) return true;
      const text = blockText(node);
      for (
        let i = text.indexOf(needle);
        i >= 0 && found.length < 2;
        i = text.indexOf(needle, i + 1)
      )
        found.push(at + 1 + i + caret);
      return false;
    });
    if (found.length) return once && found.length > 1 ? null : (found[0] as number);
  }
  return null;
}

/** Least text on each side of a caret that can place it outside its own block. */
const SIDE = 8;

/** The text on both sides of a caret, from the most to the least of it, its line last. */
function bothSides(left: string, right: string): Needle[] {
  if (!left || !right) return [];
  const needles: Needle[] = [[left + right, left.length]];
  const [before, after] = [left.split(LEAF).at(-1) as string, right.split(LEAF)[0] as string];
  for (let k = Math.max(left.length, right.length) - 1; k >= SIDE; k--) {
    const l = left.slice(-k);
    needles.push([l + right.slice(0, k), l.length]);
  }
  if (before && after && before.length + after.length >= SIDE)
    needles.push([before + after, before.length]);
  return needles;
}

/** Whether the text on one side of a caret, or around an empty block, is still beside it. */
function keepsSide([left, right]: [string, string], [newLeft, newRight]: [string, string]) {
  if (!left && !right) return true;
  return (!!left && newLeft.endsWith(left)) || (!!right && newRight.startsWith(right));
}

/**
 * Where a caret at `pos` in `before` goes after `tr`, which rewrote `[from, to)` of the new
 * document: the same place in the text when that text is still there, else the nearest place
 * in the block that took the place of its own. It leaves its block only for a place with text
 * on both sides of it.
 */
function caretAfter(tr: Transaction, before: Node, pos: number, from: number, to: number): number {
  const start = tr.mapping.map(pos, -1);
  const $start = tr.doc.resolve(start);
  const near = sides(before, pos);
  const [left, right] = near;
  const both = bothSides(left, right);
  if ($start.parent.inlineContent) {
    if (keepsSide(near, sides(tr.doc, start))) return start;
    return (
      textAt(tr.doc, $start.before(), $start.after(), both) ??
      textAt(tr.doc, from, to, both, true) ??
      start
    );
  }
  const moved = textAt(tr.doc, from, to, [...both, [left, left.length], [right, 0]]);
  if (moved !== null) return moved;
  const inside = Selection.findFrom($start, 1, true);
  if (inside && inside.from <= tr.mapping.map(pos, 1)) return inside.from;
  return Selection.near($start, -1).from;
}

/** Whether `[from, from + nodes.size)` of `doc` is `nodes` but for ids of blocks it kept. */
function holds(doc: Node, from: number, nodes: Fragment): boolean {
  const content = doc.slice(from, from + nodes.size).content;
  if (content.childCount !== nodes.childCount) return false;
  for (let i = 0; i < nodes.childCount; i++)
    if (!equalIgnoringSids(content.child(i), nodes.child(i))) return false;
  return true;
}

function morphed(m: Morph, before: Node, from: number, to: number, nodes: Fragment): boolean {
  const size = before.content.size - (to - from) + nodes.size;
  try {
    return (
      morphContent(m, from, before.slice(from, to).content, nodes) &&
      m.tr.doc.content.size === size &&
      holds(m.tr.doc, from, nodes)
    );
  } catch {
    return false;
  }
}

/**
 * Turn `[from, to)` of `tr.doc`, whose blocks were `before`'s, into `nodes`, parsed into
 * `source`, changing only what differs inside the blocks, and keep a text selection at its
 * place in the text. The blocks kept are bound to `source`. False, with `tr` and `source`
 * untouched, when the result would not be `nodes`.
 */
export function fineChange(
  tr: Transaction,
  before: Node,
  from: number,
  to: number,
  nodes: Fragment,
  source: SourceMap,
): boolean {
  const m: Morph = { tr: new Transform(tr.doc), source, bindings: new Map() };
  if (!morphed(m, before, from, to, nodes)) return false;
  bindBlocks(source, m.bindings);
  const { selection } = tr;
  for (const step of m.tr.steps) tr.step(step);
  if (selection instanceof TextSelection) {
    const place = (pos: number) => caretAfter(tr, before, pos, from, from + nodes.size);
    const anchor = tr.doc.resolve(place(selection.anchor));
    tr.setSelection(TextSelection.between(anchor, tr.doc.resolve(place(selection.head))));
  }
  return true;
}
