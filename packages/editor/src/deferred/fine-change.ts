import { type Fragment, type Node, Slice } from "prosemirror-model";
import { Selection, TextSelection, type Transaction } from "prosemirror-state";
import { Transform } from "prosemirror-transform";
import { morphContent } from "./morph.ts";

/** Text of a textblock with one character for each inline leaf, so offsets are positions. */
function blockText(block: Node): string {
  return block.textBetween(0, block.content.size, undefined, "\ufffc");
}

/** Up to this many characters on each side of the caret find its place in moved text. */
const CONTEXT = 16;

/**
 * Where the text around `pos` in `before` is in `[from, to)` of `doc`: both sides of it, else
 * the side before, else the side after. Null when it is not there.
 */
function sameTextAt(before: Node, pos: number, doc: Node, from: number, to: number) {
  const $pos = before.resolve(pos);
  const text = blockText($pos.parent);
  const offset = $pos.parentOffset;
  const left = text.slice(Math.max(0, offset - CONTEXT), offset);
  const right = text.slice(offset, offset + CONTEXT);
  const tries: [string, number][] = [
    [left + right, left.length],
    [left, left.length],
    [right, 0],
  ];
  for (const [needle, caret] of tries) {
    if (!needle) continue;
    let found: number | null = null;
    doc.nodesBetween(from, to, (node, at) => {
      if (found !== null) return false;
      if (!node.isTextblock) return true;
      const index = blockText(node).indexOf(needle);
      if (index >= 0) found = at + 1 + index + caret;
      return false;
    });
    if (found !== null) return found;
  }
  return null;
}

/**
 * Where a caret at `pos` in `before` goes after `tr`, which rewrote `[from, to)` of the new
 * document: the same place in the text when that text is still there, else the nearest place
 * in the block that took the place of its own.
 */
function caretAfter(tr: Transaction, before: Node, pos: number, from: number, to: number): number {
  const start = tr.mapping.map(pos, -1);
  const end = tr.mapping.map(pos, 1);
  const $start = tr.doc.resolve(start);
  if ($start.parent.inlineContent) return start;
  const moved = sameTextAt(before, pos, tr.doc, from, to);
  if (moved !== null) return moved;
  const inside = Selection.findFrom($start, 1, true);
  if (inside && inside.from <= end) return inside.from;
  return Selection.near($start, -1).from;
}

/**
 * Turn `[from, to)` of `tr.doc`, whose blocks were `before`'s, into `nodes`, changing only what
 * differs inside the blocks, and keep a text selection at its place in the text. False, with
 * `tr` untouched, when the result would not be exactly `nodes`.
 */
export function fineChange(
  tr: Transaction,
  before: Node,
  from: number,
  to: number,
  nodes: Fragment,
): boolean {
  const fine = new Transform(tr.doc);
  const morphed =
    morphContent(fine, from, before.slice(from, to).content, nodes) &&
    fine.doc.eq(tr.doc.replace(from, to, new Slice(nodes, 0, 0)));
  if (!morphed) return false;
  const { selection } = tr;
  for (const step of fine.steps) tr.step(step);
  if (selection instanceof TextSelection) {
    const place = (pos: number) => caretAfter(tr, before, pos, from, from + nodes.size);
    const anchor = tr.doc.resolve(place(selection.anchor));
    tr.setSelection(TextSelection.between(anchor, tr.doc.resolve(place(selection.head))));
  }
  return true;
}
