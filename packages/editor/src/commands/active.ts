import { redoDepth, undoDepth } from "prosemirror-history";
import type { MarkType } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import { schema } from "../schema.ts";
import type { ActiveState } from "../types.ts";
import { listAround } from "./blocks.ts";

function markActive(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

/** Toolbar state of the selection. Cost follows the selection's depth and size, not the document. */
export function activeState(state: EditorState): ActiveState {
  const { $from } = state.selection;
  const { marks, nodes } = schema;
  const inHeading = $from.parent.type === nodes.heading;
  const list = listAround($from);
  const task =
    list?.node.type === nodes.bullet_list && list.node.firstChild?.attrs.checked !== null;
  let blockquote = false;
  for (let depth = $from.depth; depth > 0; depth--)
    if ($from.node(depth).type === nodes.blockquote) blockquote = true;
  return {
    bold: !inHeading && markActive(state, marks.strong),
    italic: markActive(state, marks.em),
    strike: markActive(state, marks.strike),
    code: markActive(state, marks.code),
    link: markActive(state, marks.link),
    bulletList: list?.node.type === nodes.bullet_list && !task,
    orderedList: list?.node.type === nodes.ordered_list,
    taskList: Boolean(task),
    blockquote,
    heading: inHeading ? $from.parent.attrs.level : 0,
    canUndo: undoDepth(state) > 0,
    canRedo: redoDepth(state) > 0,
  };
}

export function sameActive(a: ActiveState | null, b: ActiveState): boolean {
  if (!a) return false;
  for (const key of Object.keys(b) as (keyof ActiveState)[]) if (a[key] !== b[key]) return false;
  return true;
}
