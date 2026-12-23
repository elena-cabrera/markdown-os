import type { Node } from "prosemirror-model";
import { describe, expect, it } from "vitest";
import { commandFor } from "../../../src/commands/run.ts";
import { parseMarkdown } from "../../../src/markdown/index.ts";
import { Headless } from "./headless.ts";

function lists(doc: Node): Node[] {
  const found: Node[] = [];
  doc.descendants((node) => {
    if (node.type.name.endsWith("_list")) found.push(node);
  });
  return found;
}

describe("new formatting takes the style of the nearest one of its kind", () => {
  const text = "Uses __strong__ and _em_ everywhere, then plain words.\n";

  it.each([
    ["bold", "Uses __strong__ and _em_ everywhere, then __plain__ words.\n"],
    ["italic", "Uses __strong__ and _em_ everywhere, then _plain_ words.\n"],
  ] as const)("%s on a selection", (command, expected) => {
    const ed = new Headless(text);
    ed.select(ed.find("plain", true), ed.find("plain"));
    ed.run(commandFor(command));
    expect(ed.save()).toBe(expected);
  });

  it("bold on the word at the caret takes the style after it when none is before, else the default", () => {
    const ed = new Headless("first word\n\nthen __strong__\n");
    ed.select(ed.find("wo"));
    ed.run(commandFor("bold"));
    expect(ed.save()).toBe("first __word__\n\nthen __strong__\n");
    const plain = new Headless("plain words\n\n_em_\n");
    plain.select(plain.find("pla"));
    plain.run(commandFor("bold"));
    expect(plain.save()).toBe("**plain** words\n\n_em_\n");
  });

  it("Shift-Enter writes the break the file uses", () => {
    const ed = new Headless("one  \ntwo\n\nthree\n");
    ed.select(ed.find("three"));
    ed.key("Shift-Enter");
    ed.type("four");
    expect(ed.save()).toBe("one  \ntwo\n\nthree  \nfour\n");
  });

  it("Shift-Enter in a paragraph does not take the <br> of a table cell", () => {
    const ed = new Headless("Line one\\\ntwo\n\n| a | b<br>c |\n| - | - |\n| 1 | 2 |\n\nPara x\n");
    ed.select(ed.find("Para "));
    ed.key("Shift-Enter");
    expect(ed.save()).toContain("Para \\\nx\n");
  });

  it("a new bullet list takes the marker, a new ordered list the delimiter", () => {
    const ed = new Headless("* a\n* b\n\n1) one\n\nbullets\n\nnumbers\n");
    ed.select(ed.find("bullets"));
    ed.run(commandFor("bulletList"));
    ed.select(ed.find("numbers"));
    ed.run(commandFor("orderedList"));
    expect(ed.save()).toBe("* a\n* b\n\n1) one\n\n* bullets\n\n1) numbers\n");
  });

  it("a list converted to the other kind takes that kind's style and keeps its id", () => {
    const ed = new Headless("* a\n\n- x\n- y\n");
    const sid = lists(ed.doc)[1]?.attrs.sid;
    ed.select(ed.find("x"));
    ed.run(commandFor("orderedList"));
    ed.select(ed.find("a"));
    ed.run(commandFor("orderedList"));
    const after = lists(ed.doc);
    expect(after[1]?.attrs.sid).toBe(sid);
    expect(after.map((list) => list.attrs.delim)).toEqual([".", "."]);
  });
});

describe("changing a heading's level", () => {
  it("keeps its source id and style", () => {
    const ed = new Headless("## Setting up ##\n");
    const { sid } = ed.doc.child(0).attrs;
    ed.select(ed.find("up"));
    ed.run(commandFor("h3"));
    expect(ed.doc.child(0).attrs).toEqual({ sid, level: 3, style: "atx" });
  });

  it("keeps a setext heading underlined at levels 1 and 2, ATX above", () => {
    const ed = new Headless("Title\n=====\n");
    ed.select(ed.find("Title"));
    ed.run(commandFor("h2"));
    expect(ed.doc.child(0).attrs.style).toBe("setext");
    expect(ed.save()).toBe("Title\n---\n");
    ed.run(commandFor("h3"));
    expect(ed.doc.child(0).attrs.style).toBe("atx");
    expect(ed.save()).toBe("### Title\n");
  });

  it("back to a paragraph keeps the id, also through remove formatting", () => {
    const ed = new Headless("# One\n\n# Two\n");
    const [one, two] = [ed.doc.child(0).attrs.sid, ed.doc.child(1).attrs.sid];
    ed.select(ed.find("One"));
    ed.run(commandFor("h1"));
    ed.select(ed.find("Two"));
    ed.run(commandFor("removeFormat"));
    expect(ed.doc.child(0).attrs).toEqual({ sid: one });
    expect(ed.doc.child(1).attrs).toEqual({ sid: two });
  });
});

describe("lifting an item out of the middle of a list", () => {
  const text = "Intro\n\n3. Third\n4. Fourth\n5. Fifth\n";

  it.each([
    ["Backspace at its start", (ed: Headless) => ed.key("Backspace")],
    ["Shift-Tab", (ed: Headless) => ed.key("Shift-Tab")],
    ["the toolbar", (ed: Headless) => ed.run(commandFor("orderedList"))],
  ])("with %s numbers the rest from where they were, as a new list", (_how, lift) => {
    const ed = new Headless(text);
    ed.select(ed.find("Fourth", true));
    lift(ed);
    expect(ed.save()).toBe("Intro\n\n3. Third\n\nFourth\n\n5. Fifth\n");
    const [first, rest] = lists(ed.doc);
    expect(rest?.attrs.start).toBe(5);
    expect(rest?.attrs.sid).toBeNull();
    expect(first?.attrs.sid).not.toBeNull();
  });

  it("with Enter on an empty item numbers the rest from where they were", () => {
    const ed = new Headless("3. a\n4. b\n5. c\n");
    ed.select(ed.find("a"));
    ed.key("Enter");
    ed.key("Enter");
    ed.type("x");
    expect(ed.save()).toBe("3. a\n\nx\n\n5. b\n6. c\n");
    expect(lists(ed.doc)[1]?.attrs.sid).toBeNull();
  });

  it.each([
    [
      "an ordered list",
      "1. a\n   1. x\n   2. y\n   3. z\n2. b\n",
      "1. a\n   1. x\n2. y\n   1. z\n3. b\n",
    ],
    ["a bullet list", "- a\n  1. x\n  2. y\n  3. z\n- b\n", "- a\n  1. x\n- y\n  1. z\n- b\n"],
  ])(
    "nested in %s: the rest goes in the lifted item and the outer list stays tight",
    (_kind, text, saved) => {
      for (const key of ["Shift-Tab", "Backspace"]) {
        const ed = new Headless(text);
        ed.select(ed.find("y", true));
        ed.key(key);
        expect(ed.save()).toBe(saved);
        expect(lists(ed.doc)[0]?.attrs.tight).toBe(true);
        expect(parseMarkdown(saved).doc.firstChild?.attrs.tight).toBe(true);
      }
    },
  );

  it("the first item: the rest keeps its numbers", () => {
    const ed = new Headless(text);
    ed.select(ed.find("Third", true));
    ed.key("Backspace");
    expect(ed.save()).toBe("Intro\n\nThird\n\n4. Fourth\n5. Fifth\n");
  });

  it("a nested item: the items after it keep their numbers under it", () => {
    const ed = new Headless("1. a\n\n   3. b\n   4. c\n   5. d\n");
    ed.select(ed.find("c", true));
    ed.key("Shift-Tab");
    const numbers = lists(ed.doc).map((list) => list.attrs.start);
    expect(numbers).toEqual([1, 3, 5]);
    const sids = lists(ed.doc).map((list) => list.attrs.sid);
    expect(new Set(sids.filter((sid) => sid !== null)).size).toBe(
      sids.filter((sid) => sid !== null).length,
    );
  });

  it("a bullet list split in two does not share its id", () => {
    const ed = new Headless("- a\n- b\n- c\n");
    ed.select(ed.find("b", true));
    ed.key("Backspace");
    const [first, rest] = lists(ed.doc);
    expect(first?.attrs.sid).not.toBe(rest?.attrs.sid);
  });
});

describe("insert commands in a table cell", () => {
  const text = "| a | b |\n|---|---|\n| one | two |\n";

  /** Every table has a header row and rows of one length. */
  function tablesWellFormed(doc: Node) {
    doc.descendants((node) => {
      if (node.type.name !== "table") return true;
      expect(node.firstChild?.firstChild?.type.name).toBe("table_header");
      const widths = new Set<number>();
      node.forEach((row) => {
        widths.add(row.childCount);
      });
      expect(widths.size).toBe(1);
      return false;
    });
  }

  it.each([
    "horizontalRule",
    "math",
    "mermaid",
    "bulletList",
    "orderedList",
    "taskList",
    "blockquote",
  ] as const)("%s puts the block after the table", (command) => {
    const ed = new Headless(text);
    ed.select(ed.find("one"));
    expect(ed.run(commandFor(command))).toBe(true);
    expect(ed.doc.child(0).type.name).toBe("table");
    expect(ed.save().startsWith(`${text}\n`)).toBe(true);
    expect(ed.doc.childCount).toBe(2);
    tablesWellFormed(ed.doc);
    const reread = parseMarkdown(ed.save()).doc;
    tablesWellFormed(reread);
  });

  it("a code block from Mod-E goes after the table with the caret in it", () => {
    const ed = new Headless(text);
    ed.select(ed.find("one"));
    ed.run(commandFor("code"));
    expect(ed.doc.child(1).type.name).toBe("code_block");
    expect(ed.state.selection.$from.parent.type.name).toBe("code_block");
  });

  it("a list or quote leaves the caret in its new paragraph", () => {
    const ed = new Headless(text);
    ed.select(ed.find("one"));
    ed.run(commandFor("bulletList"));
    ed.type("item");
    expect(ed.save()).toBe(`${text}\n- item\n`);
  });
});
