import { describe, expect, it } from "vitest";
import {
  buildTree,
  type FolderNode,
  filterTree,
  flattenTree,
  treeOrder,
} from "../../src/lib/tree.ts";

function shape(folder: FolderNode): unknown[] {
  return folder.children.map((child) =>
    child.type === "file" ? child.name : { [child.name]: shape(child) },
  );
}

describe("buildTree", () => {
  it("lists folders first, then files, by case-insensitive name", () => {
    const tree = buildTree(["b.md", "A.md", "zeta/x.md", "Alpha/y.markdown", "c.MD"]);
    expect(shape(tree)).toEqual([
      { Alpha: ["y.markdown"] },
      { zeta: ["x.md"] },
      "A.md",
      "b.md",
      "c.MD",
    ]);
  });

  it("keeps only markdown files and the folders that contain them", () => {
    const tree = buildTree(["notes.txt", "img/a.png", "docs/a.md"]);
    expect(shape(tree)).toEqual([{ docs: ["a.md"] }]);
  });

  it("gives nested folders their full relative path", () => {
    const tree = buildTree(["a/b/c.md"]);
    const a = tree.children[0] as FolderNode;
    const b = a.children[0] as FolderNode;
    expect([a.path, b.path, b.children[0]?.path]).toEqual(["a", "a/b", "a/b/c.md"]);
  });

  it("treeOrder returns files in the order the tree shows them", () => {
    expect(treeOrder(["z.md", "a/z.md", "b.md"])).toEqual(["a/z.md", "b.md", "z.md"]);
  });
});

describe("filterTree", () => {
  const tree = buildTree(["notes/todo.md", "notes/ideas.md", "readme.md", "Todo/x.md"]);

  it("matches file names case-insensitively and keeps their ancestors", () => {
    expect(shape(filterTree(tree, "TODO") as FolderNode)).toEqual([
      { notes: ["todo.md"] },
      { Todo: [] },
    ]);
  });

  it("returns the root with no children when nothing matches", () => {
    expect(filterTree(tree, "nothing")?.children).toEqual([]);
  });

  it("returns the tree unchanged for a blank query", () => {
    expect(filterTree(tree, "  ")).toBe(tree);
  });
});

describe("flattenTree", () => {
  it("lists rows in display order with their level and place, skipping closed folders", () => {
    const tree = buildTree(["a/x.md", "a/y.md", "b/z.md", "top.md"]);
    const rows = flattenTree(tree, (folder) => folder.path !== "b");
    expect(
      rows.map((row) => [row.node.name, row.level, row.position, row.siblings, row.expanded]),
    ).toEqual([
      ["a", 1, 1, 3, true],
      ["x.md", 2, 1, 2, false],
      ["y.md", 2, 2, 2, false],
      ["b", 1, 2, 3, false],
      ["top.md", 1, 3, 3, false],
    ]);
  });
});
