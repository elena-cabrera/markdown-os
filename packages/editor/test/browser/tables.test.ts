import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { clickAfter, clickBefore, type Harness, setup, type } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

const table = "| a | b |\n| - | - |\n| c | d |";

function rows(): string[][] {
  const out: string[][] = [];
  h.doc().descendants((node) => {
    if (node.type.name === "table_row") {
      const cells: string[] = [];
      node.forEach((cell) => {
        cells.push(cell.textContent);
      });
      out.push(cells);
      return false;
    }
    return true;
  });
  return out;
}

function button(label: string): HTMLElement {
  const el = h.mount.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!el) throw new Error(`no button "${label}"`);
  return el;
}

describe("tables", () => {
  it("ArrowUp from below a table enters its last row, with no gap cursor between cells", async () => {
    h = setup("x\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nbelow\n");
    await h.editor.preload();
    await clickBefore(h, "below");
    await type("{ArrowUp}");
    expect(h.editor.session?.state.selection.toJSON().type).toBe("text");
    await type("Z");
    expect(rows()).toHaveLength(2);
    expect(rows().every((cells) => cells.length === 2)).toBe(true);
    expect(rows()[1]?.join("")).toContain("Z");
  });

  it("Tab selects the next cell's text and adds a row after the last one", async () => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "a");
    await type("1{Tab}2");
    expect(rows()).toEqual([
      ["a1", "2"],
      ["c", "d"],
    ]);
    await clickAfter(h, "d");
    await type("{Tab}e");
    expect(rows()).toEqual([
      ["a1", "2"],
      ["c", "d"],
      ["e", ""],
    ]);
  });

  it("Shift+Tab moves back a cell, selecting its text", async () => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "d");
    await type("{Shift>}{Tab}{/Shift}x");
    expect(rows()[1]).toEqual(["x", "d"]);
  });

  it("Enter moves down a row, and adds one from the last row", async () => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "b");
    await type("{Enter}x{Enter}y");
    expect(rows()).toEqual([
      ["a", "b"],
      ["c", "dx"],
      ["", "y"],
    ]);
  });

  it("the toolbar shows the size and adds and removes rows and columns", async () => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "a");
    await expect
      .poll(() => h.mount.querySelector(".md-table-toolbar")?.textContent)
      .toContain("2 rows");
    await userEvent.click(button("Add row below"));
    expect(rows()).toHaveLength(3);
    await userEvent.click(button("Add column right"));
    expect(rows()[0]).toHaveLength(3);
    expect(rows()[0]?.[1]).toBe("Column");
    await userEvent.click(button("Remove row"));
    await userEvent.click(button("Remove column"));
    expect(rows()).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("aligns the caret's column and toggles the alignment off", async () => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "b");
    await userEvent.click(button("Align column center"));
    const aligns = () => {
      const out: unknown[] = [];
      h.doc().descendants((node) => {
        if (node.type.name === "table_cell" || node.type.name === "table_header")
          out.push(node.attrs.align);
        return true;
      });
      return out;
    };
    expect(aligns()).toEqual([null, "center", null, "center"]);
    // The toolbar redraws on the next frame.
    await expect
      .poll(() => button("Align column center").getAttribute("aria-pressed"))
      .toBe("true");
    await userEvent.click(button("Align column center"));
    expect(aligns()).toEqual([null, null, null, null]);
  });

  it("hovering a cell shows edge handles that delete its row", async () => {
    h = setup(`${table}\n| e | f |`);
    await h.editor.preload();
    const cell = [...h.mount.querySelectorAll("td")].find((td) => td.textContent === "c");
    if (!cell) throw new Error("no cell");
    await userEvent.hover(cell);
    await expect
      .poll(() => h.mount.querySelector<HTMLElement>(".md-table-handles")?.hidden)
      .toBe(false);
    await userEvent.hover(button("Delete row"));
    await expect.poll(() => h.mount.querySelectorAll(".md-cell-delete-preview").length).toBe(2);
    await userEvent.click(button("Delete row"));
    expect(rows()).toEqual([
      ["a", "b"],
      ["e", "f"],
    ]);
  });

  it("Delete table removes it and undo restores it", async () => {
    h = setup(`intro\n\n${table}`);
    await h.editor.preload();
    await clickAfter(h, "a");
    await userEvent.click(button("Delete table"));
    expect(rows()).toEqual([]);
    h.editor.run("undo");
    expect(rows()).toHaveLength(2);
  });

  it("the table command inserts a table with the first header selected", async () => {
    h = setup("");
    await h.editor.preload();
    h.editor.focus();
    h.editor.run("table");
    await type("Name");
    expect(rows()[0]?.[0]).toBe("Name");
    expect(rows()[1]?.[0]).toBe("Value");
  });
});
