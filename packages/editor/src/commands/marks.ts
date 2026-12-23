import { toggleMark } from "prosemirror-commands";
import type { Mark, MarkType, Node } from "prosemirror-model";
import type { Command } from "prosemirror-state";
import { styleAttrs } from "./style.ts";

const wordChar = /[\p{L}\p{N}_]/u;

/** Range of the word around `pos` in its textblock, or null when `pos` is not inside a word. */
export function wordAt(doc: Node, pos: number): { from: number; to: number } | null {
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  if (!parent.isTextblock) return null;
  const text = parent.textBetween(0, parent.content.size, undefined, "\ufffc");
  const offset = $pos.parentOffset;
  let from = offset;
  let to = offset;
  while (from > 0 && wordChar.test(text[from - 1] ?? "")) from--;
  while (to < text.length && wordChar.test(text[to] ?? "")) to++;
  if (from === offset || to === offset) return null;
  const start = $pos.start();
  return { from: start + from, to: start + to };
}

/**
 * Toggle a mark on the selection. A caret inside a word applies it to that word and keeps the
 * caret where it was; elsewhere a caret toggles the mark for the next typed text. A new mark
 * is written like the nearest one of its kind (`__` stays `__`).
 */
export function toggleMarkSmart(type: MarkType): Command {
  return (state, dispatch) => {
    const { selection } = state;
    const attrs = dispatch && styleAttrs(state.doc, selection.from, type, "markup");
    if (selection.empty) {
      const word = wordAt(state.doc, selection.from);
      if (word && !selection.$from.parent.type.spec.code) {
        if (!dispatch) return true;
        const has = state.doc.rangeHasMark(word.from, word.to, type);
        const tr = has
          ? state.tr.removeMark(word.from, word.to, type)
          : state.tr.addMark(word.from, word.to, type.create(attrs || null));
        dispatch(tr);
        return true;
      }
    }
    return toggleMark(type, attrs || null)(state, dispatch);
  };
}

/** The run of `type` (one link, say) that contains or touches `pos`, within its textblock. */
export function markRange(
  doc: Node,
  pos: number,
  type: MarkType,
): { from: number; to: number } | null {
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  const target = $pos.parentOffset;
  let best: { from: number; to: number } | null = null;
  let run: { from: number; to: number; mark: Mark } | null = null;
  let offset = 0;
  const close = () => {
    if (run && run.from <= target && target <= run.to && (!best || target < run.to)) best = run;
    run = null;
  };
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i);
    const mark = type.isInSet(child.marks);
    if (!(mark && run?.mark.eq(mark))) close();
    if (mark) {
      run ??= { from: offset, to: offset, mark };
      run.to = offset + child.nodeSize;
    }
    offset += child.nodeSize;
  }
  close();
  const found = best as { from: number; to: number } | null;
  return found && { from: $pos.start() + found.from, to: $pos.start() + found.to };
}
