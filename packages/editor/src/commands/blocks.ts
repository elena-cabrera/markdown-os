import { lift, setBlockType, wrapIn } from "prosemirror-commands";
import type { Node, NodeType, ResolvedPos } from "prosemirror-model";
import { liftListItem, wrapInList } from "prosemirror-schema-list";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { schema } from "../schema.ts";

const { heading, paragraph, blockquote, bullet_list, ordered_list, list_item } = schema.nodes;

/** Make the selected blocks headings of `level`, or paragraphs when they already are. */
export function toggleHeading(level: number): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.parent.type === heading && $from.parent.attrs.level === level) {
      return setBlockType(paragraph)(state, dispatch);
    }
    return setBlockType(heading, { level })(state, dispatch);
  };
}

export const toggleBlockquote: Command = (state, dispatch) => {
  if (ancestor(state.selection.$from, blockquote)) return lift(state, dispatch);
  return wrapIn(blockquote)(state, dispatch);
};

/** The innermost list around `$pos`, with its position. */
export function listAround($pos: ResolvedPos): { node: Node; pos: number } | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type === bullet_list || node.type === ordered_list)
      return { node, pos: $pos.before(depth) };
  }
  return null;
}

function ancestor($pos: ResolvedPos, type: NodeType): Node | null {
  for (let depth = $pos.depth; depth > 0; depth--)
    if ($pos.node(depth).type === type) return $pos.node(depth);
  return null;
}

function isTaskList(list: Node): boolean {
  return list.firstChild?.attrs.checked !== null;
}

/** Set `checked` on every item of the list at `pos`. */
function setItemsChecked(tr: Transaction, pos: number, list: Node, checked: boolean | null) {
  list.forEach((item, offset) => {
    if ((item.attrs.checked === null) !== (checked === null)) {
      tr.setNodeMarkup(pos + 1 + offset, null, { ...item.attrs, checked });
    }
  });
}

/**
 * Toolbar list commands. In a list of the same kind they lift the items out of it; in another
 * kind of list they convert that list; elsewhere they wrap the selected blocks.
 */
export function toggleList(kind: "bullet" | "ordered" | "task"): Command {
  const type = kind === "ordered" ? ordered_list : bullet_list;
  return (state, dispatch) => {
    const list = listAround(state.selection.$from);
    if (list) {
      const sameKind =
        list.node.type === type &&
        (kind === "ordered" || isTaskList(list.node) === (kind === "task"));
      if (sameKind) return liftListItem(list_item)(state, dispatch);
      if (dispatch) {
        const tr = state.tr;
        if (list.node.type !== type) tr.setNodeMarkup(list.pos, type);
        setItemsChecked(tr, list.pos, list.node, kind === "task" ? false : null);
        dispatch(tr);
      }
      return true;
    }
    return wrapAsList(state, kind, dispatch);
  };
}

function wrapAsList(
  state: EditorState,
  kind: "bullet" | "ordered" | "task",
  dispatch?: (tr: Transaction) => void,
) {
  const type = kind === "ordered" ? ordered_list : bullet_list;
  if (kind !== "task") return wrapInList(type)(state, dispatch);
  return wrapInList(type)(state, (tr) => {
    const list = listAround(tr.selection.$from);
    if (list) setItemsChecked(tr, list.pos, list.node, false);
    dispatch?.(tr);
  });
}

/** Clear inline formatting and links; headings become paragraphs. */
export const removeFormat: Command = (state, dispatch) => {
  if (!dispatch) return true;
  const { from, to, empty } = state.selection;
  const tr = state.tr;
  if (empty) tr.setStoredMarks([]);
  else {
    for (const mark of ["strong", "em", "strike", "code", "link", "html_tag"] as const) {
      tr.removeMark(from, to, schema.marks[mark]);
    }
  }
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type === heading) tr.setNodeMarkup(pos, paragraph);
    return !node.isTextblock;
  });
  dispatch(tr);
  return true;
};
