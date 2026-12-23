import type { Node } from "prosemirror-model";
import type { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import {
  parseMarkdown,
  sameContent,
  serializeMarkdown,
  toMarkdown,
} from "../../../src/markdown/index.ts";
import { inlineMarkdown } from "../../../src/markdown/inline-serialize.ts";
import { schema } from "../../../src/schema.ts";
import { grammarDocument } from "./fuzz/markdown.ts";
import { checkWrite } from "./fuzz/oracles.ts";
import { random } from "./fuzz/random.ts";
import { find, open, topPos } from "./helpers.ts";

const {
  doc: docType,
  paragraph,
  heading,
  hard_break,
  soft_break,
  image,
  html_inline,
} = schema.nodes;
const doc = (...content: Node[]) => docType.create(null, content);
const para = (...content: Node[]) => paragraph.create(null, content);

function edit(source: string, change: (tr: Transform, doc: Node) => void) {
  const { doc, write, edit } = open(source);
  const tr = edit();
  change(tr, doc);
  return { out: write(tr.doc), edited: tr.doc };
}

function readsAs(markdown: string, expected: Node): boolean {
  return sameContent(parseMarkdown(markdown).doc, expected);
}

function sources(markdown: string): string[] {
  const found: string[] = [];
  parseMarkdown(markdown).doc.descendants((node) => {
    if (node.type.name === "source_block") found.push(node.attrs.source);
    return true;
  });
  return found;
}

describe("tabs", () => {
  it("a footnote definition reads the same whether its indentation is tabs or spaces", () => {
    const tabs = ">>\t[^n1]: The footnote\n>>\t    continued\n";
    const spaces = ">>  [^n1]: The footnote\n>>      continued\n";
    expect(sources(tabs)).toEqual(["[^n1]: The footnote\n     continued"]);
    expect(sources(spaces)).toEqual(sources(tabs));
    const { doc, source } = parseMarkdown(`- x\n\n\t${tabs.slice(3)}`);
    expect(serializeMarkdown(doc, source)).toBe(`- x\n\n\t${tabs.slice(3)}`);
  });

  it("an item's first line does not reach indented code under a wide marker", () => {
    const { out, edited } = edit("-\tone\n\n>\tquote with tab\n", (tr, doc) => {
      const quoted = doc.child(1).child(0);
      tr.delete(topPos(doc, 1), doc.content.size);
      const item = schema.nodes.list_item.create(null, quoted);
      tr.insert(tr.doc.child(0).nodeSize - 1, item);
    });
    expect(readsAs(out, edited)).toBe(true);
  });
});

describe("blocks that move", () => {
  it("a list item moved out of its list does not turn its lazy lines into a table", () => {
    const { out, edited } = edit("- a\n  - b\nlazy\n| H0 | H1\n| --- | --- |\n", (tr, doc) => {
      const outer = doc.child(0).child(0);
      const inner = outer.child(1);
      const at = 1 + 1 + outer.child(0).nodeSize;
      tr.delete(at, at + inner.nodeSize);
      tr.insert(tr.doc.child(0).nodeSize - 1, inner.child(0));
    });
    expect(out).toBe("- a\n- b\n  lazy\n  | H0 | H1\n  \\| --- | --- |\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("items under an emptied first item keep their nesting", () => {
    const source =
      "para issues.\n\n* AAZ\n\n    * o\n\n       * color x\n\n       * width\n\n       * class\n";
    const { out, edited } = edit(source, (tr, doc) => tr.delete(find(doc, "ues"), find(doc, "x")));
    expect(out).toBe("para issx\n\n*   *  * width\n\n       * class\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("indented code that now follows a footnote definition is fenced", () => {
    const { out, edited } = edit("    code\n\n[^1]: note\n\ntext [^1]\n", (tr, doc) => {
      const code = doc.child(0);
      tr.delete(0, code.nodeSize);
      tr.insert(tr.doc.child(0).nodeSize, code);
    });
    expect(out).toBe("[^1]: note\n\n```\ncode\n```\n\ntext [^1]\n");
    expect(readsAs(out, edited)).toBe(true);
  });
});

describe("text that could open a block", () => {
  it("a row without outer pipes gets one when its first cell could start a block", () => {
    const { out, edited } = edit("a | b\n--- | ---\nc | d\n", (tr, doc) =>
      tr.insert(find(doc, "c"), schema.text("# ")),
    );
    expect(out).toBe("a | b\n--- | ---\n|# c | d\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a line like a table delimiter row stays paragraph text", () => {
    const written = doc(
      para(
        schema.text("x"),
        hard_break.create(),
        schema.text("| a | b"),
        soft_break.create(),
        schema.text("| - | - |"),
      ),
    );
    expect(toMarkdown(written)).toBe("x\\\n| a | b\n\\| - | - |\n");
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("TeX with a line break stays on the line of a heading", () => {
    const { out, edited } = edit("a $x\ny$ b\n", (tr) =>
      tr.setNodeMarkup(0, heading, { level: 2 }),
    );
    expect(out).toBe("## a $x y$ b\n");
    expect(readsAs(out, edited)).toBe(true);
  });
});

describe("inline content markdown holds in one way only", () => {
  it("a code span of a no-break space between spaces keeps its spaces", () => {
    const code = schema.marks.code.create();
    const written = doc(para(schema.text("a"), schema.text(" \u00a0 ", [code]), schema.text("b")));
    expect(toMarkdown(written)).toBe("a`  \u00a0  `b\n");
    expect(readsAs(toMarkdown(written), written)).toBe(true);
  });

  it("link text may hold a footnote reference", () => {
    const parsed = parseMarkdown("[a [^1]](/u)\n\n[^1]: n\n").doc.child(0);
    expect(parsed.childCount).toBe(2);
    parsed.forEach((child) => {
      expect(child.marks.map((mark) => mark.type.name)).toEqual(["link"]);
    });
    expect(parsed.child(1).type.name).toBe("footnote_ref");
  });

  it("an HTML tag around an image alone is written as its two tags", () => {
    const sub = schema.marks.html_tag.create({ tag: "sub", open: "<sub>", close: "</sub>" });
    const written = doc(
      para(schema.text("a "), image.create({ src: "i.png", alt: "x" }, null, [sub])),
    );
    const out = toMarkdown(written);
    expect(out).toBe("a <sub>![x](i.png)</sub>\n");
    const reread = parseMarkdown(out).doc.child(0);
    expect(reread.child(1).type).toBe(html_inline);
    expect(readsAs(out, written)).toBe(true);
  });

  it("a link around a reference image is written again when its definition goes", () => {
    const { out, edited } = edit("[![v][img]][home]\n\n[img]: /i.png\n[home]: /h\n", (tr, doc) => {
      const at = topPos(doc, 2);
      tr.delete(at, at + doc.child(2).nodeSize);
    });
    expect(out).toBe("[![v][img]](/h)\n\n[img]: /i.png\n");
    expect(readsAs(out, edited)).toBe(true);
  });
});

/** Whether `doc`, written fresh, reads back as markdown can hold it, all its text included. */
function writesBack(written: Node): boolean {
  return checkWrite(written, toMarkdown(written)) === null;
}

describe("what the ladder could not write", () => {
  const { em, strong, html_tag } = schema.marks;
  const tag = html_tag.create({ tag: "sub", open: "<sub>", close: "</sub>" });
  const item = (...content: Node[]) =>
    schema.nodes.bullet_list.create(null, schema.nodes.list_item.create(null, content));

  it("a paragraph of a byte order mark is written as a reference, not dropped", () => {
    expect(writesBack(doc(para(schema.text("\ufeff")), para(schema.text("x"))))).toBe(true);
  });

  it("a URL split over text nodes is not linked", () => {
    const one = strong.create({ markup: "**" });
    const other = strong.create({ markup: "__" });
    const written = doc(para(schema.text("http", [one]), schema.text("://e.co", [other])));
    expect(writesBack(written)).toBe(true);
  });

  it("a line break after leading whitespace is dropped with it", () => {
    const tagged = para(
      schema.text("\t"),
      soft_break.create(),
      html_inline.create({ html: "<kbd>" }),
    );
    expect(inlineMarkdown(tagged, "block", 2, {})).toBe("&#32;<kbd>");
    expect(writesBack(doc(item(tagged)))).toBe(true);
  });

  it("emphasis inside strong text next to punctuation keeps both", () => {
    const both = [em.create(), strong.create()];
    const written = doc(
      para(
        schema.text("[a]", [...both, schema.marks.code.create()]),
        schema.nodes.math_inline.create({ tex: "a $ b" }, null, [strong.create()]),
        schema.text("<b>", both),
        schema.text(" ", [strong.create()]),
        html_inline.create({ html: "</kbd>" }, null, [strong.create()]),
      ),
    );
    expect(writesBack(written)).toBe(true);
  });

  it("a line break at the start of a tag is written inside it", () => {
    const written = doc(
      heading.create({ level: 5 }, [
        soft_break.create(null, null, [tag]),
        schema.text("> no", [tag]),
        schema.text("$"),
      ]),
    );
    expect(writesBack(written)).toBe(true);
  });

  it("a tag pair around emphasis delimiters only is two raw tags", () => {
    const parsed = parseMarkdown("<kbd>**</kbd>**\n").doc.child(0);
    expect(parsed.childCount).toBe(2);
    expect(parsed.child(1).marks.map((mark) => mark.type.name)).toEqual(["strong"]);
  });

  it("inline math with no TeX is not written as text", () => {
    const empty = schema.nodes.math_inline.create({ tex: "" });
    expect(inlineMarkdown(para(schema.text("a"), empty), "block", 0, {})).toBe("a");
  });

  it("raw HTML that does not open an HTML block is written as its text", () => {
    const written = doc(schema.nodes.html_block.create({ html: "+ <!-- c --> &#35;" }));
    expect(writesBack(written)).toBe(true);
  });

  it("a line break written as a reference stays one", () => {
    const literal = schema.marks.literal.create({ src: "&#10;" });
    expect(writesBack(doc(para(schema.text("\n", [literal])), para(schema.text("x"))))).toBe(true);
  });

  it("a line break before trailing bold spaces does not leave a reference behind", () => {
    const written = doc(
      para(schema.text("a*b"), soft_break.create(), schema.text("  ", [strong.create()])),
    );
    expect(toMarkdown(written)).toBe("a*b\n");
  });

  it("an item opening with a blank line before raw HTML that reads as text", () => {
    const html = schema.nodes.html_block.create({ html: ". <!-- c -->" });
    const list = schema.nodes.ordered_list.create(
      null,
      schema.nodes.list_item.create(null, [para(), html]),
    );
    expect(writesBack(doc(list))).toBe(true);
  });

  it("an HTML block inside nested containers holds its own lines", () => {
    const text = grammarDocument(random(Math.imul(9, 0x9e3779b1) + 16600));
    const htmls: string[] = [];
    parseMarkdown(text).doc.descendants((node) => {
      if (node.type.name === "html_block") htmls.push(node.attrs.html.trim());
      return true;
    });
    expect(htmls.length).toBeGreaterThan(0);
    expect(htmls.filter((html) => !html.startsWith("<"))).toEqual([]);
  });

  it("emphasis after a byte order mark, which emphasis does not see as whitespace", () => {
    const italic = em.create();
    const written = doc(
      heading.create({ level: 1 }, [
        schema.text("|\ufeff"),
        schema.text("---", [italic]),
        schema.text("x", [italic]),
      ]),
    );
    expect(writesBack(written)).toBe(true);
  });

  it("a code span written over two lines is written again in a heading", () => {
    const { out, edited } = edit("`a\nb` c\n", (tr) => tr.setNodeMarkup(0, heading, { level: 2 }));
    expect(out).toBe("## `a b` c\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a paragraph of a linked line break is blank", () => {
    const link = schema.marks.link.create({ href: "/u" });
    const written = doc(para(schema.text("a")), para(soft_break.create(null, null, [link])));
    expect(writesBack(written)).toBe(true);
  });

  it("a paragraph of a line break inside a tag is blank", () => {
    const written = doc(para(schema.text("a")), para(soft_break.create(null, null, [tag])));
    expect(writesBack(written)).toBe(true);
  });

  it("a line break after a hard break, which is not written, does not part a tag", () => {
    const written = doc(
      para(
        schema.text("a", [tag]),
        hard_break.create(null, null, [tag]),
        soft_break.create(),
        schema.text("b", [tag]),
      ),
    );
    expect(writesBack(written)).toBe(true);
  });

  it("a tag around no text keeps the formatting around it", () => {
    const bold = strong.create();
    const written = doc(
      para(hard_break.create(null, null, [bold, tag]), schema.text(" alpha", [bold])),
    );
    expect(writesBack(written)).toBe(true);
  });

  it("a link around code holding `]:` does not read as a definition", () => {
    const marks = [schema.marks.link.create({ href: "/a" }), schema.marks.code.create()];
    expect(writesBack(doc(para(schema.text("x]:y", marks))))).toBe(true);
  });

  it("link text opening with `^` is not a footnote reference", () => {
    const { out, edited } = edit("[\\[^1](/a)\n\n[^1]: The note.\n", (tr, doc) =>
      tr.delete(find(doc, "["), find(doc, "^")),
    );
    expect(out).toBe("[\\^1](/a)\n\n[^1]: The note.\n");
    expect(readsAs(out, edited)).toBe(true);
  });

  it("a comment left open in a list item takes the blank line after it", () => {
    const { ordered_list, list_item, html_block } = schema.nodes;
    const open = html_block.create({ html: "<!-- c --  >" });
    const list = ordered_list.create({ tight: false }, [
      list_item.create(null, [para(schema.text("a")), open]),
      list_item.create(null, para(schema.text("b", [strong.create()]))),
    ]);
    expect(writesBack(doc(list))).toBe(true);
  });

  it("TeX lines in a quote that a tab would turn into quotes", () => {
    const math = schema.nodes.math_inline.create({ tex: "\nx\n\t> > ", delim: "$$" });
    expect(writesBack(doc(schema.nodes.blockquote.create(null, para(math))))).toBe(true);
  });

  it("a backslash before a space written as a reference", () => {
    const link = schema.marks.link.create({ href: "/u" });
    const literal = schema.marks.literal.create({ src: "\\" });
    const written = doc(
      para(schema.text("a", [link]), schema.text("\\", [link, literal]), schema.text(" ", [link])),
    );
    expect(writesBack(written)).toBe(true);
  });

  it("a comment left open is closed when a block follows it", () => {
    const open = schema.nodes.html_block.create({ html: "<!-- c ->" });
    expect(writesBack(doc(open, para(schema.text("x"))))).toBe(true);
  });

  it("a comment left open stays hidden, its lines kept, when a block follows it", () => {
    const { out, edited } = edit("Title\n---\n<!-- c ->\n\nnotes\n", (tr, doc) =>
      tr.insert(doc.content.size, para(schema.text("x"))),
    );
    expect(out).toBe("Title\n---\n<!-- c ->\n\nnotes\n-->\n\nx\n");
    expect(checkWrite(edited, out)).toBeNull();
  });

  it("ordered lists side by side with both delimiters taken stay apart", () => {
    const { out, edited } = edit("1) a\n\n1. c\n\n1) d\n", (tr, doc) =>
      tr.insert((doc.firstChild as Node).nodeSize, doc.firstChild as Node),
    );
    expect(checkWrite(edited, out)).toBeNull();
  });

  it("inline HTML that is no tag is its text", () => {
    const { table, table_row, table_header, table_cell, math_inline } = schema.nodes;
    const cell = table_cell.create(null, [
      html_inline.create({ html: "<!--" }),
      math_inline.create({ tex: " y ", delim: "$`" }),
    ]);
    const head = table_row.create(null, table_header.create(null, schema.text("h")));
    expect(writesBack(doc(table.create(null, [head, table_row.create(null, cell)])))).toBe(true);
  });

  it("two line breaks inside a tag are one", () => {
    const written = doc(
      para(
        schema.text("a", [tag]),
        soft_break.create(null, null, [tag]),
        soft_break.create(null, null, [tag]),
        schema.text("b", [tag]),
      ),
    );
    expect(writesBack(written)).toBe(true);
  });

  it("a tag around a line break is the same as a tag around a space", () => {
    const written = doc(para(soft_break.create(null, null, [tag])));
    expect(writesBack(written)).toBe(true);
  });
});
