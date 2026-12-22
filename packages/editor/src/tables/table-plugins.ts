import { keymap } from "prosemirror-keymap";
import type { Plugin } from "prosemirror-state";
import { tableEditing } from "prosemirror-tables";
import { enterInCell, shiftTabInCell, tabInCell } from "./table-commands.ts";
import { tableControlsPlugin } from "./table-controls.ts";

/**
 * Everything tables need beyond their nodes: cell selection and normalisation, Tab and Enter
 * between cells, and the table toolbar and handles drawn in `overlay`. Loaded on first use.
 * Goes before the editor's keymap, so these keys win inside a table.
 */
export function tablePlugins(overlay: HTMLElement): Plugin[] {
  return [
    tableEditing({ allowTableNodeSelection: true }),
    keymap({ Enter: enterInCell, Tab: tabInCell, "Shift-Tab": shiftTabInCell }),
    tableControlsPlugin(overlay),
  ];
}
