import type { Node } from "prosemirror-model";
import type { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import { parseMarkdown, sameContent, toMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { written } from "./fuzz/oracles.ts";
import { find, open } from "./helpers.ts";

const { paragraph, blockquote, bullet_list, list_item, hard_break, horizontal_rule } = schema.nodes;
const text = (value: string, marks: ("em" | "strong")[] = []) =>
  schema.text(
    value,
    marks.map((name) => schema.marks[name].create()),
  );
const para = (...content: Node[]) => paragraph.create(null, content);
const doc = (...content: Node[]) => schema.nodes.doc.create(null, content);

/** Applies `change` to the parsed `source` and writes the result back. */
function edit(source: string, change: (tr: Transform, doc: Node) => void) {
  const { doc, write, edit } = open(source);
  const tr = edit();
  change(tr, doc);
  return { out: write(tr.doc), edited: tr.doc };
}

/** Whether `markdown` parses back to `expected`, as far as markdown can hold it. */
function readsAs(markdown: string, expected: Node): boolean {
  return sameContent(parseMarkdown(markdown).doc, written(expected));
}

/** Position of the first node `test` accepts. */
function posOf(doc: Node, test: (node: Node) => boolean): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && test(node)) found = pos;
    return found < 0;
  });
  return found;
}

describe("edits found by fuzzing keep content and stay small", () => {
  it("a task item whose first line moves down loses its box only once", () => {
    const { out, edited } = edit("- [X] first line\n  second line\n- next\n", (tr) =>
      tr.insert(2, [paragraph.create(), horizontal_rule.create()]),
    );
    expect(out).toBe("- [x]\n  ***\n  first line\n  second line\n- next\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("two quotes next to each other stay two quotes", () => {
    const { out, edited } = edit("> [!WARNING]\n> careful\n\n- x\n", (tr, doc) =>
      tr.insert(doc.child(0).nodeSize, blockquote.create(null, para(text("after")))),
    );
    expect(out).toBe("> [!WARNING]\n> careful\n\n> after\n\n- x\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a fence that ran to the end is closed when a block follows it", () => {
    const { out } = edit("para\n\n```js\ncode\n", (tr, doc) =>
      tr.insert(doc.content.size, para(text("after"))),
    );
    expect(out).toBe("para\n\n```js\ncode\n```\n\nafter\n");
  });

  it("a link destination ending in a backslash keeps the backslash", () => {
    const { out, edited } = edit("[a](b)\n", (tr) =>
      tr.addMark(1, 2, schema.marks.link.create({ href: "https://e.com/p\\" })),
    );
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a backslash right before a mark that closes stays a backslash", () => {
    const link = schema.marks.link.create({ href: "/u" });
    const strong = schema.marks.strong.create();
    const written = doc(
      para(schema.text("/", [link]), schema.text("\\", [link, strong]), schema.text("g", [strong])),
    );
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("a new item takes the indentation of the list it joins", () => {
    const source = "* top\n    * options\n\n       * class\n";
    const { out, edited } = edit(source, (tr, doc) => {
      const classList = posOf(
        doc,
        (node) => node.type === bullet_list && node.textContent === "class",
      );
      const item = (doc.nodeAt(classList) as Node).child(0);
      tr.delete(classList, classList + (doc.nodeAt(classList) as Node).nodeSize);
      tr.insert(
        posOf(tr.doc, (node) => node.type === list_item && node.textContent === "options"),
        item,
      );
    });
    expect(out).toBe("* top\n    * class\n\n    * options\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("an item whose content would read as a thematic break starts it on the next line", () => {
    const { out, edited } = edit("- a\n", (tr) =>
      tr.replaceWith(2, 5, [paragraph.create(), horizontal_rule.create()]),
    );
    expect(out).toBe("-\n  ---\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("blocks after an item whose text starts with spaces stay in the item", () => {
    const { out, edited } = edit(" Returns.\n\n# Next\n", (tr, doc) =>
      tr.wrap(tr.doc.resolve(0).blockRange(tr.doc.resolve(doc.content.size)) as never, [
        { type: bullet_list, attrs: { tight: true } },
        { type: list_item, attrs: {} },
      ]),
    );
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a heading with nothing to underline is written with hashes", () => {
    const heading = schema.nodes.heading.create({ level: 1, style: "setext" }, text(" "));
    expect(toMarkdown(doc(para(text("a")), heading))).toBe("a\n\n#\n");
  });

  it("an underlined heading that would read as a table is written with hashes", () => {
    const heading = schema.nodes.heading.create({ level: 2, style: "setext" }, text("a|"));
    const written = doc(heading);
    expect(toMarkdown(written)).toBe("## a|\n");
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("an alert whose first block cannot follow its marker gets a blank line", () => {
    const written = doc(blockquote.create({ alert: "note" }, horizontal_rule.create()));
    expect(toMarkdown(written)).toBe("> [!NOTE]\n>\n> ---\n");
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("a lone task box before a list that cannot interrupt a paragraph gets a blank line", () => {
    const inner = schema.nodes.ordered_list.create({ start: 0, delim: ")" }, [
      list_item.create(null, para(text("a"))),
    ]);
    const written = doc(
      bullet_list.create(null, list_item.create({ checked: true }, [paragraph.create(), inner])),
    );
    expect(toMarkdown(written)).toBe("- [x]\n\n  0) a\n");
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("text typed into an empty quote stays in the quote", () => {
    const { out, edited } = edit(">\n\n### h\n", (tr) => tr.insert(2, text("<!--")));
    expect(out).toBe(">\n>\\<!--\n\n### h\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a line break followed only by spaces is written as <br>", () => {
    const written = doc(para(text("a"), hard_break.create(), text(" ")));
    expect(toMarkdown(written)).toBe("a<br>\n");
  });

  it("a backslash before a line break written as <br> is escaped", () => {
    const written = doc(para(text("a\\"), hard_break.create({ markup: "  \n" })));
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("emphasis that starts with a line break does not crash", () => {
    const written = doc(para(text("a"), hard_break.create({}, null, [schema.marks.em.create()])));
    expect(() => toMarkdown(written)).not.toThrow();
  });

  it("a blank line is not doubled after a block that already ends with one", () => {
    const source = "- a\n\n  ```js\n  x\n\t  ```\n\n## 1.7.0\n";
    const { out } = edit(source, (tr, doc) => {
      const pos = posOf(doc, (node) => node.type.name === "heading");
      tr.setNodeMarkup(pos, undefined, { ...doc.nodeAt(pos)?.attrs, level: 6 });
    });
    expect(out).toBe(source.replace("## ", "###### "));
  });

  it("indented code opening an item is written one space after the marker", () => {
    const source = "1.  a\n";
    const { out } = edit(source, (tr) =>
      tr.replaceWith(3, 6, [
        paragraph.create(),
        schema.nodes.code_block.create({ fence: null, info: "" }, text("code")),
      ]),
    );
    expect(out).toBe("1.     code\n");
    expect(parseMarkdown(out).doc.firstChild?.firstChild?.lastChild?.textContent).toBe("code");
  });

  it("a new item in a tab-indented list keeps its second paragraph", () => {
    const { out, edited } = edit("- x\n\n  1.\ta\n", (tr) =>
      tr.insert(
        find(tr.doc, "a") + 2,
        list_item.create(null, [para(text("new")), para(text("second"))]),
      ),
    );
    expect(readsAs(out, edited)).toBe(true);
  });

  it("two lists kept apart by blank lines after an empty item round-trip", () => {
    const source = "-\n\n\n\n- a\n";
    const { write, doc } = open(source);
    expect(write(doc)).toBe(source);
  });

  it("a bare URL that the next link would extend is written as a link", () => {
    const url = "https://e.com/a";
    const link = (href: string, kind: string) => schema.marks.link.create({ href, kind });
    const written = doc(
      para(
        schema.text(url, [link(url, "bare")]),
        text("."),
        schema.text("s", [link("/x", "inline")]),
      ),
    );
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it.each([
    "Intro line.\nRepo: https://github.com/a/b`#main` here.\n",
    "Intro: **https://e.com/api**`x` here.\n",
  ])("a bare URL followed by a code span is kept when another line is edited: %j", (source) => {
    const { out } = edit(source, (tr) => tr.insert(find(tr.doc, "Intro") + 5, text("s")));
    expect(out).toBe(source.replace("Intro", "Intros"));
  });

  it("a colon after a footnote reference in mid-line is not escaped", () => {
    const source = "See [^1]: details here.\n\n[^1]: The note.\n";
    expect(toMarkdown(parseMarkdown(source).doc)).toBe(source);
    const { out } = edit(source, (tr) => tr.insert(find(tr.doc, "details") + 7, text("s")));
    expect(out).toBe(source.replace("details", "detailss"));
  });

  it("a paragraph moved out of a list does not let a lazy line open a block", () => {
    const { out, edited } = edit("- a\n=\n", (tr, doc) => {
      const item = doc.child(0).child(0);
      tr.replaceWith(0, doc.content.size, item.child(0));
    });
    expect(readsAs(out, edited)).toBe(true);
  });

  it("an unchanged paragraph using a deleted definition is written again", () => {
    const { out, edited } = edit("[x][r]\n\n[r]: /u\n", (tr, doc) =>
      tr.delete(doc.child(0).nodeSize, doc.content.size),
    );
    expect(out).toBe("[x](/u)\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a changed cell in an aligned column keeps the column width", () => {
    const source = "| Name   | Value |\n|--------|------:|\n| alpha  |     1 |\n";
    const { out } = edit(source, (tr) => {
      tr.insert(find(tr.doc, "alpha") + 5, text("!"));
      tr.insert(find(tr.doc, "1") + 1, text("2"));
    });
    expect(out).toBe("| Name   | Value |\n|--------|------:|\n| alpha! |    12 |\n");
  });
});

describe("earlier fuzz findings", () => {
  it("splitting a list item gives the new half a marker of its own", () => {
    const { out, edited } = edit("- one two\n- three\n", (tr) => tr.split(find(tr.doc, "two"), 2));
    expect(out).toBe("- one\n- two\n- three\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a new indented code block does not merge with the one before it", () => {
    const { out, edited } = edit("    a\n", (tr, doc) =>
      tr.insert(
        doc.content.size,
        schema.nodes.code_block.create({ fence: null, info: "" }, text("b")),
      ),
    );
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a line break typed into text is a soft break", () => {
    const written = doc(para(text("a\nb")));
    expect(toMarkdown(written)).toBe("a\nb\n");
  });

  it("inline HTML opening a paragraph does not become an HTML block", () => {
    const comment = schema.nodes.html_inline.create({ html: "<!-- c -->" });
    const written = doc(para(comment, text(" x")));
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("emptying the first item of a list after a paragraph keeps the list", () => {
    const { out, edited } = edit("a\n- b\n- c\n", (tr) =>
      tr.delete(find(tr.doc, "b"), find(tr.doc, "b") + 1),
    );
    expect(readsAs(out, edited)).toBe(true);
  });

  it("moving the first item of a numbered list keeps the start number", () => {
    const { out } = edit("3. a\n4. b\n", (tr, doc) => {
      const list = doc.child(0);
      tr.replaceWith(1, list.nodeSize - 1, [list.child(1), list.child(0)]);
    });
    expect(out).toBe("3. b\n4. a\n");
  });

  it("a heading turned into a paragraph does not run into the paragraph above", () => {
    const { out, edited } = edit("a\n# h\n", (tr, doc) =>
      tr.setNodeMarkup(doc.child(0).nodeSize, paragraph),
    );
    expect(out).toBe("a\n\nh\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("indented code added to a quote written as `>x` stays code", () => {
    const { out, edited } = edit(">a\n", (tr) =>
      tr.insert(4, schema.nodes.code_block.create({ fence: null, info: "" }, text("code"))),
    );
    expect(readsAs(out, edited)).toBe(true);
  });

  it("emphasis that cannot flank where it is uses a character reference", () => {
    const written = doc(para(text("a"), text("(b)", ["em"])));
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("an exclamation mark before a link stays text", () => {
    const link = schema.marks.link.create({ href: "/u" });
    const written = doc(para(text("!"), schema.text("x", [link])));
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("one emphasis written with two different markups is one run", () => {
    const star = schema.marks.em.create({ markup: "*" });
    const under = schema.marks.em.create({ markup: "_" });
    const written = doc(para(schema.text("a", [under]), schema.text("b", [star])));
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("a task box with an empty first paragraph stands on its own line", () => {
    const heading = schema.nodes.heading.create({ level: 1 }, text("h"));
    const written = doc(
      bullet_list.create(null, list_item.create({ checked: true }, [paragraph.create(), heading])),
    );
    expect(toMarkdown(written)).toBe("- [x]\n  # h\n");
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("inline math written with double dollars does not open a math block", () => {
    const math = schema.nodes.math_inline.create({ tex: "x", delim: "$$" });
    const written = doc(para(math, text(" y")));
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });
});
