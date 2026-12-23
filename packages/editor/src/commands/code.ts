import { toggleMark } from "prosemirror-commands";
import type { Command } from "prosemirror-state";
import { schema } from "../schema.ts";
import { insertCodeBlock } from "./insert.ts";
import { markRange } from "./marks.ts";

const code = schema.marks.code;

/**
 * Mod+E: toggle inline code on a one-line selection, unwrap the code span the caret is in,
 * or insert a code block when nothing is selected.
 */
export const toggleCode: Command = (state, dispatch) => {
  const { selection } = state;
  if (selection.$from.parent.type.spec.code) return false;
  if (!selection.empty) {
    if (!selection.$from.sameParent(selection.$to)) return false;
    return toggleMark(code)(state, dispatch);
  }
  const range = code.isInSet(selection.$from.marks()) && markRange(state.doc, selection.from, code);
  if (range) {
    dispatch?.(state.tr.removeMark(range.from, range.to, code));
    return true;
  }
  return insertCodeBlock(state, dispatch);
};
