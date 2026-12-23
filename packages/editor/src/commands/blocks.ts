import { lift, setBlockType, wrapIn } from "prosemirror-commands";
import type { Attrs, Node, NodeType, ResolvedPos } from "prosemirror-model";
import { liftListItem, wrapInList } from "prosemirror-schema-list";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { schema } from "../schema.ts";
import { tableDepth } from "../tables/table-support.ts";
import { insertEmptyBlock } from "./insert.ts";
import { keepNumbering } from "./list-split.ts";
import { styleAttrs } from "./style.ts";

const { heading, paragraph, blockquote, bullet_list, ordered_list, list_item } = schema.nodes;

/**
 * Turn the selected textblocks into `type`. Each keeps its source id, so the serializer still
 * knows how the author wrote it (`## Title ##` keeps its closing hashes at another level).
 */
function setTextblocks(type: NodeType, attrs: (node: Node) => Attrs): Command {
  return (state, dispatch) => {
    if (!setBlockType(type)(state)) return false;
    if (dispatch) {
      const tr = state.tr;
      for (const { $from, $to } of state.selection.ranges)
        tr.setBlockType($from.pos, $to.pos, type, attrs);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** A setext heading stays underlined at levels 1 and 2; other levels can only be ATX. */
function headingAttrs(level: number) {
  return (node: Node): Attrs => {
    const setext = node.type === heading && node.attrs.style === "setext" && level <= 2;
    return { sid: node.attrs.sid, level, style: setext ? "setext" : "atx" };
  };
}

const paragraphAttrs = (node: Node): Attrs => ({ sid: node.attrs.sid });

/** Make the selected blocks headings of `level`, or paragraphs when they already are. */
export function toggleHeading(level: number): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.parent.type === heading && $from.parent.attrs.level === level) {
      return setTextblocks(paragraph, paragraphAttrs)(state, dispatch);
    }
    return setTextblocks(heading, headingAttrs(level))(state, dispatch);
  };
}

export const toggleBlockquote: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (tableDepth($from))
    return insertEmptyBlock(blockquote.create(null, paragraph.create()))(state, dispatch);
  if (ancestor($from, blockquote)) return lift(state, dispatch);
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

/** The marker or delimiter of the nearest list of `type`, for a new one. */
function listStyle(state: EditorState, type: NodeType): Attrs {
  const attr = type === ordered_list ? "delim" : "marker";
  return styleAttrs(state.doc, state.selection.from, type, attr);
}

/**
 * Toolbar list commands. In a list of the same kind they lift the items out of it; in another
 * kind of list they convert that list; in a table they add a list after it; elsewhere they wrap
 * the selected blocks.
 */
export function toggleList(kind: "bullet" | "ordered" | "task"): Command {
  const type = kind === "ordered" ? ordered_list : bullet_list;
  return (state, dispatch) => {
    if (tableDepth(state.selection.$from)) {
      const checked = kind === "task" ? false : null;
      const item = list_item.create({ checked }, paragraph.create());
      return insertEmptyBlock(type.create(listStyle(state, type), item))(state, dispatch);
    }
    const list = listAround(state.selection.$from);
    if (list) {
      const sameKind =
        list.node.type === type &&
        (kind === "ordered" || isTaskList(list.node) === (kind === "task"));
      if (sameKind) return keepNumbering(liftListItem(list_item))(state, dispatch);
      if (dispatch) {
        const tr = state.tr;
        if (list.node.type !== type) {
          const { sid, tight } = list.node.attrs;
          tr.setNodeMarkup(list.pos, type, { sid, tight, ...listStyle(state, type) });
        }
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
  const attrs = dispatch && listStyle(state, type);
  if (kind !== "task") return wrapInList(type, attrs)(state, dispatch);
  return wrapInList(type, attrs)(state, (tr) => {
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
    if (node.type === heading) tr.setNodeMarkup(pos, paragraph, paragraphAttrs(node));
    return !node.isTextblock;
  });
  dispatch(tr);
  return true;
};
