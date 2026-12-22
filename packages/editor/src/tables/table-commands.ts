import type { Node } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  Selection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import {
  addColumn,
  addRow,
  goToNextCell,
  isInTable,
  removeColumn,
  removeRow,
  selectedRect,
  TableMap,
  type TableRect,
} from "prosemirror-tables";
import { type CellAlign, schema } from "../schema.ts";

/** Where a cell sits: its table and the cell's row and column. */
export interface CellRef {
  tablePos: number;
  table: Node;
  map: TableMap;
  row: number;
  col: number;
}

/** The cell that contains `pos`, or null outside tables. */
export function cellAt(doc: Node, pos: number): CellRef | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = $pos.node(depth).type.spec.tableRole;
    if (role !== "cell" && role !== "header_cell") continue;
    const table = $pos.node(depth - 2);
    const tablePos = $pos.before(depth - 2);
    const map = TableMap.get(table);
    const rect = map.findCell($pos.before(depth) - tablePos - 1);
    return { tablePos, table, map, row: rect.top, col: rect.left };
  }
  return null;
}

function rectOf(ref: CellRef): TableRect {
  return {
    left: ref.col,
    right: ref.col + 1,
    top: ref.row,
    bottom: ref.row + 1,
    map: ref.map,
    table: ref.table,
    tableStart: ref.tablePos + 1,
  };
}

/** Put the caret at the end of the cell at (row, col) of the table at `tablePos`. */
function caretInCell(tr: Transaction, tablePos: number, row: number, col: number) {
  const table = tr.doc.nodeAt(tablePos);
  if (!table) return tr;
  const map = TableMap.get(table);
  const r = Math.max(0, Math.min(row, map.height - 1));
  const c = Math.max(0, Math.min(col, map.width - 1));
  const cellPos = tablePos + 1 + (map.map[r * map.width + c] ?? 0);
  const cell = tr.doc.nodeAt(cellPos);
  return tr.setSelection(TextSelection.create(tr.doc, cellPos + 1 + (cell?.content.size ?? 0)));
}

/** New header cells read "Column", as in v1. */
function labelNewHeaders(tr: Transaction, tablePos: number, col: number) {
  const table = tr.doc.nodeAt(tablePos);
  if (!table) return;
  const map = TableMap.get(table);
  for (let row = map.height - 1; row >= 0; row--) {
    const cellPos = tablePos + 1 + (map.map[row * map.width + col] ?? 0);
    const cell = tr.doc.nodeAt(cellPos);
    if (cell?.type === schema.nodes.table_header && cell.content.size === 0) {
      tr.insertText("Column", cellPos + 1);
    }
  }
}

export function addRowBelow(ref: CellRef): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const tr = addRow(state.tr, rectOf(ref), ref.row + 1);
    dispatch(caretInCell(tr, ref.tablePos, ref.row + 1, ref.col).scrollIntoView());
    return true;
  };
}

export function addColumnRight(ref: CellRef): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const tr = addColumn(state.tr, rectOf(ref), ref.col + 1);
    labelNewHeaders(tr, ref.tablePos, ref.col + 1);
    dispatch(caretInCell(tr, ref.tablePos, ref.row, ref.col + 1));
    return true;
  };
}

export function deleteRowAt(ref: CellRef): Command {
  return (state, dispatch) => {
    if (ref.map.height <= 1) return false;
    if (!dispatch) return true;
    const tr = state.tr;
    removeRow(tr, rectOf(ref), ref.row);
    dispatch(caretInCell(tr, ref.tablePos, ref.row, ref.col));
    return true;
  };
}

export function deleteColumnAt(ref: CellRef): Command {
  return (state, dispatch) => {
    if (ref.map.width <= 1) return false;
    if (!dispatch) return true;
    const tr = state.tr;
    removeColumn(tr, rectOf(ref), ref.col);
    dispatch(caretInCell(tr, ref.tablePos, ref.row, ref.col));
    return true;
  };
}

export function deleteTableAt(ref: CellRef): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const tr = state.tr.delete(ref.tablePos, ref.tablePos + ref.table.nodeSize);
    if (tr.doc.childCount === 0) tr.insert(0, schema.nodes.paragraph.create());
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(ref.tablePos, tr.doc.content.size))));
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** Set the alignment of every cell in the column (written back as `:--`, `:-:`, `--:`). */
export function setColumnAlign(ref: CellRef, align: CellAlign): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const tr = state.tr;
    const seen = new Set<number>();
    for (let row = 0; row < ref.map.height; row++) {
      const offset = ref.map.map[row * ref.map.width + ref.col] ?? 0;
      if (seen.has(offset)) continue;
      seen.add(offset);
      const pos = ref.tablePos + 1 + offset;
      const cell = state.doc.nodeAt(pos);
      if (cell && cell.attrs.align !== align) tr.setNodeMarkup(pos, null, { ...cell.attrs, align });
    }
    dispatch(tr);
    return true;
  };
}

export function columnAlign(ref: CellRef): CellAlign {
  return ref.table.nodeAt(ref.map.map[ref.row * ref.map.width + ref.col] ?? 0)?.attrs.align ?? null;
}

function selectionCell(state: EditorState): CellRef | null {
  return isInTable(state) ? cellAt(state.doc, state.selection.head) : null;
}

/** Enter in a cell: the same column of the next row, adding a row after the last one. */
export const enterInCell: Command = (state, dispatch) => {
  const ref = selectionCell(state);
  if (!ref) return false;
  if (ref.row < ref.map.height - 1) {
    dispatch?.(caretInCell(state.tr, ref.tablePos, ref.row + 1, ref.col).scrollIntoView());
    return true;
  }
  return addRowBelow(ref)(state, dispatch);
};

/**
 * Move to the next or previous cell with its text selected, so typing replaces it (as after
 * inserting a table). A text selection, not a cell selection, so that typing edits the cell.
 */
function moveToCell(direction: 1 | -1): Command {
  return (state, dispatch) =>
    goToNextCell(direction)(
      state,
      dispatch &&
        ((tr) => {
          const { from, to } = tr.selection;
          dispatch(tr.setSelection(TextSelection.create(tr.doc, from, to)));
        }),
    );
}

/** Tab: the next cell, adding a row after the last cell. */
export const tabInCell: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  if (moveToCell(1)(state, dispatch)) return true;
  const rect = selectedRect(state);
  const ref = cellAt(state.doc, state.selection.head);
  if (!ref) return false;
  if (!dispatch) return true;
  const tr = addRow(state.tr, rect, rect.map.height);
  dispatch(caretInCell(tr, ref.tablePos, ref.map.height, 0).scrollIntoView());
  return true;
};

export const shiftTabInCell: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  moveToCell(-1)(state, dispatch);
  return true;
};
