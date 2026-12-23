import { keymap } from "prosemirror-keymap";
import type { Plugin } from "prosemirror-state";
import { tableEditing } from "prosemirror-tables";
import { cellPastePlugin } from "./cell-paste.ts";
import { headerRowPlugin } from "./header-row.ts";
import { enterInCell, shiftTabInCell, tabInCell } from "./table-commands.ts";
import { tableControlsPlugin } from "./table-controls.ts";

/**
 * Everything tables need beyond their nodes: cell selection and normalisation, a header row
 * first, paste in a cell, Tab and Enter between cells, and the table toolbar and handles drawn
 * in `overlay`. Loaded on first use. Goes before the editor's keymap, so these keys win inside
 * a table.
 */
export function tablePlugins(overlay: HTMLElement): Plugin[] {
  return [
    tableEditing({ allowTableNodeSelection: true }),
    cellPastePlugin(),
    headerRowPlugin(),
    keymap({ Enter: enterInCell, Tab: tabInCell, "Shift-Tab": shiftTabInCell }),
    tableControlsPlugin(overlay),
  ];
}
