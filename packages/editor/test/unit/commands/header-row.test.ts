import type { Node } from "prosemirror-model";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../../../src/markdown/index.ts";
import {
  addColumnRight,
  type CellRef,
  cellAt,
  deleteRowAt,
} from "../../../src/tables/table-commands.ts";
import { tablePlugins } from "../../../src/tables/table-plugins.ts";

/** The cell types of each row of the first table. */
function rows(doc: Node): string[][] {
  const table = doc.firstChild as Node;
  const found: string[][] = [];
  table.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      cells.push(cell.type.name);
    });
    found.push(cells);
  });
  return found;
}

/** Runs `command` with the caret in the first cell holding `text`. */
function inCell(markdown: string, text: string, command: (ref: CellRef) => unknown): Node {
  const { doc } = parseMarkdown(markdown);
  let state = EditorState.create({ doc, plugins: tablePlugins({} as HTMLElement) });
  let pos = -1;
  doc.descendants((node, at) => {
    if (pos < 0 && node.isTextblock && node.textContent === text) pos = at + 1;
  });
  state = state.apply(state.tr.setSelection(TextSelection.create(doc, pos)));
  const ref = cellAt(state.doc, pos) as CellRef;
  const run = command(ref) as (s: EditorState, d: (tr: Transaction) => void) => boolean;
  run(state, (tr) => {
    state = state.apply(tr);
  });
  return state.doc;
}

describe("a table keeps a header row first", () => {
  it("when its header row is removed", () => {
    const doc = inCell("| A | B |\n| --- | --- |\n| 1 | 2 |\n", "A", deleteRowAt);
    expect(rows(doc)).toEqual([["table_header", "table_header"]]);
  });

  it("when a column is added to a table that has only a header row", () => {
    const doc = inCell("| A | B |\n| --- | --- |\n", "B", addColumnRight);
    expect(rows(doc)).toEqual([["table_header", "table_header", "table_header"]]);
  });
});
