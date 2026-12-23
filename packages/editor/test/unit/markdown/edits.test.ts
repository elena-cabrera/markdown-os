import type { Node } from "prosemirror-model";
import { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import { schema } from "../../../src/schema.ts";
import { changedLines, find, open, topPos } from "./helpers.ts";

const { paragraph } = schema.nodes;

/** Inserts `typed` right after the first occurrence of `after` and writes the document back. */
function type(text: string, after: string, typed: string): string {
  const { doc, edit, write } = open(text);
  return write(edit().insert(find(doc, after) + after.length, schema.text(typed)).doc);
}

function nodePos(doc: Node, test: (node: Node) => boolean): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && test(node)) found = pos;
    return found < 0;
  });
  if (found < 0) throw new Error("node not found");
  return found;
}

function item(text: string): Node {
  return schema.nodes.list_item.create(null, paragraph.create(null, schema.text(text)));
}

describe("an edit rewrites only the smallest enclosing unit", () => {
  it("a nested list item", () => {
    const text = "- a\n  - b1\n  - b2\n    * c\n- d\n";
    const out = type(text, "b2", "X");
    expect(out).toBe("- a\n  - b1\n  - b2X\n    * c\n- d\n");
    expect(changedLines(text, out)).toEqual({ removed: ["  - b2\n"], added: ["  - b2X\n"] });
  });

  it("a list item written with odd markers, indentation and tabs keeps them", () => {
    const text = "*   one\n\n    more\n*\ttwo\n+ other\n";
    expect(type(text, "more", "!")).toBe("*   one\n\n    more!\n*\ttwo\n+ other\n");
    expect(type(text, "two", "!")).toBe("*   one\n\n    more\n*\ttwo!\n+ other\n");
  });

  it("a blockquote child, including lazy and nested quotes", () => {
    expect(type("> one\n>\n> two\n> - x\n", "two", "Z")).toBe("> one\n>\n> twoZ\n> - x\n");
    expect(type(">  a\n>> b\nlazy\n", "b", "Z")).toBe(">  a\n>> bZ\nlazy\n");
    expect(type("> a\nlazy\n\n> c\n", "c", "Z")).toBe("> a\nlazy\n\n> cZ\n");
  });

  it("a single table row, without reflowing the others", () => {
    const text = "| a | b |\n|:--|--:|\n| 1 | 22 |\n| 333 | 4 |\n";
    const out = type(text, "22", "5555555");
    expect(changedLines(text, out)).toEqual({
      removed: ["| 1 | 22 |\n"],
      added: ["| 1 | 225555555 |\n"],
    });
  });

  it("a table cell keeps the row's padding style and escapes pipes", () => {
    expect(type("a | b\n--|--\nx | y\n", "x", "|z")).toBe("a | b\n--|--\nx\\|z | y\n");
    expect(type("|  a  |  b  |\n| --- | --- |\n|  x  |  y  |\n", "y", "y")).toBe(
      "|  a  |  b  |\n| --- | --- |\n|  x  |  yy  |\n",
    );
  });

  it("toggling a task box changes only the box", () => {
    const text = "- [ ] one\n-  [x]  two\n";
    const { doc, edit, write } = open(text);
    const pos = nodePos(doc, (node) => node.type.name === "list_item");
    const out = write(
      edit().setNodeMarkup(pos, undefined, { ...doc.nodeAt(pos)?.attrs, checked: true }).doc,
    );
    expect(out).toBe("- [x] one\n-  [x]  two\n");
  });

  it("a paragraph in a CRLF file keeps CRLF", () => {
    const text = "# T\r\n\r\npara\r\n\r\n- a\r\n- b\r\n";
    expect(type(text, "b", "!")).toBe("# T\r\n\r\npara\r\n\r\n- a\r\n- b!\r\n");
  });

  it("a block inserted into a CRLF file uses CRLF", () => {
    const { doc, edit, write } = open("# T\r\n\r\npara\r\n");
    const out = write(
      edit().insert(
        topPos(doc, 1),
        paragraph.create(null, [
          schema.text("new"),
          schema.nodes.hard_break.create({ markup: "\\" }),
          schema.text("line"),
        ]),
      ).doc,
    );
    expect(out).toBe("# T\r\n\r\nnew\\\r\nline\r\n\r\npara\r\n");
  });

  it("an edit keeps a missing final newline and a BOM", () => {
    expect(type("a\n\nb", "b", "!")).toBe("a\n\nb!");
    expect(type("\uFEFFa\n\nb\n", "a", "!")).toBe("\uFEFFa!\n\nb\n");
  });

  it("a code block keeps its fence, info string and closing fence", () => {
    expect(type('~~~~ js title="a.js" {1,2}\ncode\n~~~~~~\n', "code", "!")).toBe(
      '~~~~ js title="a.js" {1,2}\ncode!\n~~~~~~\n',
    );
  });
});

describe("structural edits give sane output", () => {
  const blocks = "# A\n\npara one\n\n```js\ncode\n```\n\n- x\n- y\n\nlast\n";

  it("deleting a block leaves one blank line", () => {
    const { doc, edit, write } = open(blocks);
    expect(write(edit().delete(topPos(doc, 2), topPos(doc, 3)).doc)).toBe(
      "# A\n\npara one\n\n- x\n- y\n\nlast\n",
    );
  });

  it("moving a block keeps every block's bytes and separates them with blank lines", () => {
    const { doc, edit, write } = open(blocks);
    const list = doc.child(3);
    const out = write(
      edit().delete(topPos(doc, 3), topPos(doc, 4)).insert(topPos(doc, 1), list).doc,
    );
    expect(out).toBe("# A\n\n- x\n- y\n\npara one\n\n```js\ncode\n```\n\nlast\n");
  });

  it("splitting a paragraph leaves no trailing-space entity", () => {
    const { doc, edit, write } = open(blocks);
    expect(write(edit().split(find(doc, "one")).doc)).toBe(
      "# A\n\npara\n\none\n\n```js\ncode\n```\n\n- x\n- y\n\nlast\n",
    );
  });

  it("joining two paragraphs", () => {
    const { doc, edit, write } = open("one\n\ntwo\n\nthree\n");
    expect(write(edit().join(topPos(doc, 1)).doc)).toBe("onetwo\n\nthree\n");
  });

  it("duplicating a block writes it twice with a blank line between", () => {
    const { doc, edit, write } = open(blocks);
    const out = write(edit().insert(topPos(doc, 3), doc.child(2)).doc);
    expect(out).toBe(
      "# A\n\npara one\n\n```js\ncode\n```\n\n```js\ncode\n```\n\n- x\n- y\n\nlast\n",
    );
  });

  it("two adjacent lists stay apart when a block between them is deleted", () => {
    const { doc, edit, write } = open("- a\n\npara\n\n- b\n");
    const out = write(edit().delete(topPos(doc, 1), topPos(doc, 2)).doc);
    expect(out).toBe("- a\n\n* b\n");
  });

  it("an inserted ordered item continues the numbering and renumbers the rest", () => {
    const { doc, edit, write } = open("1. a\n2. b\n3. c\n");
    expect(write(edit().insert(1 + doc.child(0).child(0).nodeSize, item("new")).doc)).toBe(
      "1. a\n2. new\n3. b\n4. c\n",
    );
  });

  it("an inserted item in an all-ones list keeps all ones", () => {
    const { edit, write } = open("1) a\n1) b\n");
    expect(write(edit().insert(1, item("new")).doc)).toBe("1) new\n1) a\n1) b\n");
  });

  it("an item added to a nested list uses the siblings' marker and indentation", () => {
    const text = "- a\n  - b1\n  - b2\n    * c\n- d\n";
    const { doc, edit, write } = open(text);
    const pos = nodePos(doc, (node) => node.type.name === "list_item" && node.textContent === "c");
    const out = write(edit().insert(pos + (doc.nodeAt(pos) as Node).nodeSize, item("c2")).doc);
    expect(changedLines(text, out)).toEqual({ removed: [], added: ["    * c2\n"] });
  });

  it("appending to a file without a final newline keeps it without one", () => {
    const { doc, edit, write } = open("a\n\nb");
    expect(
      write(edit().insert(doc.content.size, paragraph.create(null, schema.text("c"))).doc),
    ).toBe("a\n\nb\n\nc");
  });

  it("a paragraph moved into a quote takes the quote's prefix", () => {
    const { doc, edit, write } = open("> > a\n\nb\n");
    const b = doc.child(1);
    const inner = doc.child(0).child(0);
    const out = write(
      edit()
        .delete(topPos(doc, 1), topPos(doc, 2))
        .insert(2 + inner.content.size, b).doc,
    );
    expect(out).toBe("> > a\n> >\n> > b\n");
  });
});

describe("reverting an edit restores the original bytes", () => {
  const files = [
    "- a\n  - b1\n  - b2\n    * c\n- d\n",
    "| a | b |\n|:--|--:|\n| 1 | 22 |\n",
    "Title\n=====\n\n> [!NOTE]\n> body\n",
    "x\r\n\r\n1) one\r\n1) two",
  ];

  it.each(files)("typing and deleting a word in %j", (text) => {
    const { doc, edit, write } = open(text);
    let pos = -1;
    doc.descendants((node, at) => {
      if (node.isText) pos = at + 1;
    });
    const typed = edit().insert(pos, schema.text("word")).doc;
    const reverted = new Transform(typed).delete(pos, pos + 4).doc;
    expect(write(typed)).not.toBe(text);
    expect(write(reverted)).toBe(text);
  });

  it("deleting and restoring a block via undo steps", () => {
    const text = "# A\n\n\n\npara\n\n```\ncode\n```\n";
    const { doc, edit, write } = open(text);
    const tr = edit().delete(topPos(doc, 1), topPos(doc, 2));
    const undo = tr.steps[0]?.invert(doc);
    if (!undo) throw new Error("no step");
    const restored = undo.apply(tr.doc).doc;
    if (!restored) throw new Error("undo failed");
    expect(write(tr.doc)).toBe("# A\n\n```\ncode\n```\n");
    expect(write(restored)).toBe(text);
  });
});
