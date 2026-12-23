import type { Node } from "prosemirror-model";
import {
  type Command,
  NodeSelection,
  Selection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { schema } from "../schema.ts";
import { tableDepth } from "../tables/table-support.ts";
import { styleAttrs } from "./style.ts";

const { paragraph, table, table_row, table_header, table_cell, bullet_list, list_item } =
  schema.nodes;

/**
 * Insert a block after the block the caret is in, or in place of it when that is an empty
 * paragraph. In a table it goes after the table, as a cell holds only text. `topLevel` inserts
 * after the outermost block instead (tables).
 */
function insertBlock(tr: Transaction, node: Node, topLevel = false): number {
  const { $from } = tr.selection;
  const depth = topLevel ? 1 : tableDepth($from) || Math.max(1, $from.depth);
  const block = $from.depth >= depth ? $from.node(depth) : null;
  if (
    block?.type === paragraph &&
    block.content.size === 0 &&
    $from
      .node(depth - 1)
      .canReplaceWith($from.index(depth - 1), $from.index(depth - 1) + 1, node.type)
  ) {
    const pos = $from.before(depth);
    tr.replaceWith(pos, pos + block.nodeSize, node);
    return pos;
  }
  const pos = $from.depth >= depth ? $from.after(depth) : tr.selection.to;
  tr.insert(pos, node);
  return pos;
}

/** Put the caret after the block at `pos`, in the next textblock or a gap cursor. */
function caretAfter(tr: Transaction, pos: number) {
  const after = pos + (tr.doc.nodeAt(pos)?.nodeSize ?? 0);
  tr.setSelection(Selection.near(tr.doc.resolve(after)));
}

export function insertAtomBlock(node: Node): Command {
  return (state, dispatch) => {
    if (dispatch) {
      const tr = state.tr;
      caretAfter(tr, insertBlock(tr, node));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

export const insertHorizontalRule = insertAtomBlock(schema.nodes.horizontal_rule.create());

export const insertMermaid: Command = (state, dispatch) =>
  insertAtomBlock(schema.nodes.mermaid.create({ code: "graph TD\n  A[Start] --> B[End]" }))(
    state,
    dispatch,
  );

export const insertMath: Command = (state, dispatch) =>
  insertAtomBlock(schema.nodes.math_block.create({ tex: "x^2 + y^2 = z^2" }))(state, dispatch);

/** An empty code block with the caret inside. */
export const insertCodeBlock: Command = (state, dispatch) => {
  if (dispatch) {
    const tr = state.tr;
    const pos = insertBlock(tr, schema.nodes.code_block.create({ info: "" }));
    tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

const cell = (type: typeof table_cell, text: string) => type.create(null, schema.text(text));

/** A 2×2 table at the top level with the caret in the first header cell. */
export const insertTable: Command = (state, dispatch) => {
  if (dispatch) {
    const node = table.create(null, [
      table_row.create(null, [cell(table_header, "Column 1"), cell(table_header, "Column 2")]),
      table_row.create(null, [cell(table_cell, "Value"), cell(table_cell, "Value")]),
    ]);
    const tr = state.tr;
    const pos = insertBlock(tr, node, true);
    // table > row > cell > text
    tr.setSelection(TextSelection.create(tr.doc, pos + 3, pos + 3 + "Column 1".length));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/** A block holding an empty paragraph (a list, a quote), with the caret in that paragraph. */
export function insertEmptyBlock(node: Node): Command {
  return (state, dispatch) => {
    if (dispatch) {
      const tr = state.tr;
      const pos = insertBlock(tr, node);
      const inside = Selection.findFrom(tr.doc.resolve(pos), 1, true);
      if (inside) tr.setSelection(inside);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** A task list with one item "Task", the word selected so typing replaces it. */
export const insertTaskList: Command = (state, dispatch) => {
  if (dispatch) {
    const node = bullet_list.create(
      styleAttrs(state.doc, state.selection.from, bullet_list, "marker"),
      list_item.create({ checked: false }, paragraph.create(null, schema.text("Task"))),
    );
    const tr = state.tr;
    const pos = insertBlock(tr, node);
    tr.setSelection(TextSelection.create(tr.doc, pos + 3, pos + 3 + "Task".length));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

export function insertImage(src: string, alt: string): Command {
  return (state, dispatch) => {
    if (dispatch) {
      const image = schema.nodes.image.create({ src, alt });
      const tr = state.tr.replaceSelectionWith(image, false);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

export function selectNodeAt(pos: number): Command {
  return (state, dispatch) => {
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
    return true;
  };
}
