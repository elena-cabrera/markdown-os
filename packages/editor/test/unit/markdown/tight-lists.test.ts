import type { Node } from "prosemirror-model";
import type { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import { canonicalMarkdown } from "../../../src/markdown/canonical.ts";
import { toMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { checkWrite } from "./fuzz/oracles.ts";
import { find, open } from "./helpers.ts";

const n = schema.nodes;
const text = (value: string) => schema.text(value);
const paragraph = (value = "") => n.paragraph.create(null, value ? text(value) : null);
const item = (...blocks: Node[]) => n.list_item.create(null, blocks);
const bullets = (...items: Node[]) => n.bullet_list.create({ tight: true }, items);

/** Applies `change` to the parsed `source` and writes it back, checked against what it reads as. */
function edit(source: string, change: (tr: Transform, doc: Node) => void): string {
  const { doc, write, edit } = open(source);
  const tr = edit();
  change(tr, doc);
  const out = write(tr.doc);
  expect(checkWrite(tr.doc, out)).toBeNull();
  return out;
}

/** `doc` written fresh, checked against what it reads as. */
function fresh(...blocks: Node[]): string {
  const doc = n.doc.create(null, blocks);
  const out = toMarkdown(doc);
  expect(checkWrite(doc, out)).toBeNull();
  return out;
}

/** Position of the `nth` node of type `name`. */
function nodePos(doc: Node, name: string, nth = 0): number {
  let seen = 0;
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === name && seen++ === nth) found = pos;
    return found < 0;
  });
  return found;
}

describe("a tight list stays tight", () => {
  it.each([
    ["a rule", "* a\n  ___\n* b\n"],
    ["an HTML block", "* a\n  <div>x</div>\n* b\n"],
    ["a comment", "* a\n  <!-- c -->\n* b\n"],
  ])("when typing in an item that holds %s", (_name, source) => {
    expect(edit(source, (tr, doc) => tr.insert(find(doc, "a") + 1, text("Z")))).toBe(
      source.replace("* a", "* aZ"),
    );
  });

  it("when typing on the empty line of an item that holds a comment", () => {
    const out = edit("+ a\n+ <!-- c -->\n", (tr, doc) =>
      tr.insert(nodePos(doc, "paragraph", 1) + 1, text("Z")),
    );
    expect(out).toBe("+ a\n+ Z\n  <!-- c -->\n");
  });

  it("when ticking the box of an item that holds a setext heading", () => {
    const out = edit("0) a\n1) b\n2)\n   c\n   ---\n3) d\n", (tr, doc) =>
      tr.setNodeAttribute(nodePos(doc, "list_item", 2), "checked", true),
    );
    expect(out).toBe("0) a\n1) b\n2) [x]\n   ## c\n3) d\n");
  });

  it("around a list that ends a lazy paragraph in an item above at any number", () => {
    const source = "1.  Build\n    -   Confirm tests\n\t2.  Publish\n    -   Upload\n";
    expect(edit(source, (tr, doc) => tr.insert(find(doc, "Build"), text("x")))).toBe(
      source.replace("Build", "xBuild"),
    );
  });

  it("around display math on one line under a list", () => {
    const source = "- a\n  - b\n  $$y$$\n- c\n";
    expect(edit(source, (tr, doc) => tr.insert(find(doc, "c"), text("x")))).toBe(
      source.replace("- c", "- xc"),
    );
  });

  it("around an item that opens with indented code under a paragraph", () => {
    const source = "* a\n  1.      * deeper\n* b\n";
    expect(edit(source, (tr, doc) => tr.insert(find(doc, "b"), text("x")))).toBe(
      source.replace("* b", "* xb"),
    );
  });
});

describe("a quote in a tight item is closed by a bare `>` line", () => {
  it("when it ends in a definition and a paragraph follows", () => {
    const quote = n.blockquote.create(
      null,
      n.source_block.create({ kind: "linkdef", source: "[r]: /u" }),
    );
    expect(fresh(bullets(item(paragraph("a"), quote, paragraph("b"))))).toBe(
      "- a\n  > [r]: /u\n  >\n  b\n",
    );
  });

  it("when it is an empty alert and a paragraph follows", () => {
    const alert = n.blockquote.create({ alert: "note" }, paragraph());
    expect(fresh(bullets(item(paragraph("a"), alert, paragraph("b"))))).toBe(
      "- a\n  > [!NOTE]\n  >\n  b\n",
    );
  });

  it("when a footnote follows a list that ends in it", () => {
    const note = n.source_block.create({ kind: "footnote", source: "[^1]: The note." });
    const quote = n.blockquote.create(null, paragraph("q"));
    const inner = bullets(item(paragraph("b"), quote));
    const doc = n.doc.create(null, [
      bullets(item(paragraph("a"), inner, note)),
      n.paragraph.create(null, [text("x"), n.footnote_ref.create({ label: "1" })]),
    ]);
    const out = toMarkdown(doc);
    expect(checkWrite(doc, out)).toBeNull();
    expect(out).toBe("- a\n  - b\n    > q\n    >\n  [^1]: The note.\n\nx[^1]\n");
  });

  it("and the list stays as written when an edit is elsewhere", () => {
    const source = "Intro\n\n- a\n  > b\n  >\n  c\n- d\n";
    expect(edit(source, (tr) => tr.insert(1, text("Q")))).toBe(`Q${source}`);
  });

  it("when a paragraph is typed under it", () => {
    const out = edit("- a\n  > b\n- c\n", (tr, doc) => {
      const quote = nodePos(doc, "blockquote");
      tr.insert(quote + (doc.nodeAt(quote) as Node).nodeSize, paragraph("new"));
    });
    expect(out).toBe("- a\n  > b\n  >\n  new\n- c\n");
  });
});

describe("blocks a tight item cannot hold together", () => {
  it("a table split in two keeps a blank line between the tables", () => {
    const out = edit("- a\n  | h |\n  | - |\n  | x |\n  | y |\n", (tr, doc) =>
      tr.split(nodePos(doc, "table_row", 2)),
    );
    expect(out).toContain("| x |\n\n");
  });

  it("HTML that cannot end a paragraph stays out of a table above it", () => {
    const table = n.table.create(null, [
      n.table_row.create(null, n.table_header.create(null, text("h"))),
      n.table_row.create(null, n.table_cell.create(null, text("x"))),
    ]);
    const html = n.html_block.create({ html: "<br>" });
    expect(fresh(bullets(item(paragraph("a"), table, html)))).toContain("| x |\n\n  <br>");
  });

  it("an item that opens blank holds its next block on the marker line", () => {
    const comment = n.html_block.create({ html: "<!-- c -->" });
    const list = bullets(item(paragraph("a"), bullets(item(paragraph(), comment))));
    const options = { env: {}, notes: new Set<string>(), plain: false };
    expect(canonicalMarkdown(list, "-", options).markdown).toBe("- a\n  - <!-- c -->");
  });

  it("display math under a list is written on one line, the list tight", () => {
    const math = n.math_block.create({ tex: "y" });
    expect(fresh(bullets(item(paragraph("a"), bullets(item(paragraph("b"))), math)))).toBe(
      "- a\n  - b\n  $$y$$\n",
    );
  });
});

describe("a new list above a list of its kind", () => {
  it("takes the other marker, the list below kept", () => {
    const out = edit("Intro:\n\n1. one\n2. two\n", (tr, doc) =>
      tr.insert(doc.child(0).nodeSize, n.ordered_list.create(null, item(paragraph("new")))),
    );
    expect(out).toBe("Intro:\n\n1) new\n\n1. one\n2. two\n");
  });
});
