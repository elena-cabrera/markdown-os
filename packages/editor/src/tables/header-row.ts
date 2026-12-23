import type { Node } from "prosemirror-model";
import { Plugin, type Transaction } from "prosemirror-state";
import { schema } from "../schema.ts";

const { table, table_header, table_cell } = schema.nodes;

/** The range of the last document that `trs` changed, or null. */
function changedRange(trs: readonly Transaction[]): [number, number] | null {
  let range: [number, number] | null = null;
  for (const tr of trs) {
    if (range) range = [tr.mapping.map(range[0], -1), tr.mapping.map(range[1], 1)];
    for (const [i, map] of tr.mapping.maps.entries()) {
      const after = tr.mapping.slice(i + 1);
      map.forEach((_oldFrom, _oldTo, from, to) => {
        const [a, b] = [after.map(from, -1), after.map(to, 1)];
        range = range ? [Math.min(range[0], a), Math.max(range[1], b)] : [a, b];
      });
    }
  }
  return range;
}

/** Make the first row of the table at `pos` header cells and the other rows body cells. */
function fixRows(tr: Transaction, node: Node, pos: number) {
  node.forEach((row, rowOffset, index) => {
    const type = index === 0 ? table_header : table_cell;
    row.forEach((cell, cellOffset) => {
      if (cell.type !== type) tr.setNodeMarkup(pos + 2 + rowOffset + cellOffset, type, cell.attrs);
    });
  });
}

/**
 * Markdown writes a table's first row as its header and only that row, so a table changed by a
 * command, a paste or a deletion gets header cells in the first row and body cells below.
 */
export function headerRowPlugin() {
  return new Plugin({
    appendTransaction(trs, _old, state) {
      const range = trs.some((tr) => tr.docChanged) && changedRange(trs);
      if (!range) return null;
      const tr = state.tr;
      state.doc.nodesBetween(range[0], range[1], (node, pos) => {
        if (node.type === table) fixRows(tr, node, pos);
        return node.type !== table && !node.isTextblock;
      });
      return tr.steps.length ? tr : null;
    },
  });
}
