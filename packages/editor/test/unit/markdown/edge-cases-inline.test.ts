import type { Mark, Node } from "prosemirror-model";
import type { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import { parseMarkdown, serializeMarkdown, toMarkdown } from "../../../src/markdown/index.ts";
import { expectedReading } from "../../../src/markdown/reading.ts";
import { schema } from "../../../src/schema.ts";
import { checkWrite } from "./fuzz/oracles.ts";
import { find, open, topPos } from "./helpers.ts";

const n = schema.nodes;
const m = schema.marks;
const text = (value: string, marks?: readonly Mark[]) => schema.text(value, marks);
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

/** `blocks` written fresh, checked against what they read as. */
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

/** Gives the link on `word` a new title, with no markup of its own (as a paste does). */
function retitle(tr: Transform, doc: Node, word: string, title: string): void {
  const at = find(doc, word);
  const link = m.link.create({ href: "http://u", title, kind: "inline", ref: null, markup: null });
  tr.removeMark(at, at + word.length, m.link).addMark(at, at + word.length, link);
}

/** The first paragraph of `source` made a level 2 heading. */
function asHeading(source: string): string {
  return edit(source, (tr) => {
    tr.setBlockType(1, 1, n.heading, { level: 2 });
  });
}

describe("a new title", () => {
  it.each([
    ["&copy;", '"\\&copy;"'],
    ["x &amp; y", '"x \\&amp; y"'],
    ["a\r\nb", '"a&#13;&#10;b"'],
    ["a\n\nb", '"a&#10;&#10;b"'],
  ])("%j keeps the paragraph's formatting and reads back as itself", (title, written) => {
    const out = edit("A **b** [l](http://u) c\n", (tr, doc) => retitle(tr, doc, "l", title));
    expect(out).toBe(`A **b** [l](http://u ${written}) c\n`);
  });

  it("on an image with a blank line keeps the paragraph whole", () => {
    const out = edit("A **b** ![i](p.png) c\n", (tr, doc) => {
      const at = nodePos(doc, "image");
      tr.setNodeMarkup(at, null, {
        ...(doc.nodeAt(at) as Node).attrs,
        title: "a\n\nb",
        markup: null,
      });
    });
    expect(out).toBe('A **b** ![i](p.png "a&#10;&#10;b") c\n');
  });
});

describe("a line break a heading or a cell cannot hold", () => {
  it.each([
    ["a ![i\nj](u) b\n", "## a ![i&#10;j](u) b\n"],
    ['a <abbr\ntitle="x">s</abbr> c\n', '## a <abbr title="x">s</abbr> c\n'],
    ['a ![i](u "t\nx") b\n', '## a ![i](u "t&#10;x") b\n'],
    ['a **b** [l](u "t\nx") c\n', '## a **b** [l](u "t&#10;x") c\n'],
  ])("in %j is written so that the heading stays one", (source, out) => {
    expect(asHeading(source)).toBe(out);
  });

  it("in a link title moved into a cell keeps the link", () => {
    const out = edit('a **b** [l](u "t\nx") c\n\n| a | b |\n|---|---|\n| zz | d |\n', (tr, doc) => {
      const para = doc.child(0);
      const at = find(doc, "zz");
      tr.replaceWith(at, at + 2, para.content).delete(0, para.nodeSize);
    });
    expect(out).toContain('| a **b** [l](u "t&#10;x") c | d |');
  });

  it("drops a TeX comment before it, which would hide the rest of the formula", () => {
    expect(asHeading("Sum $a + b % plus\nc$ end\n")).toBe("## Sum $a + b c$ end\n");
  });

  it("is a loss the check sees when a TeX comment takes what follows", () => {
    const { doc } = parseMarkdown("Sum $a + b % plus\nc$ end\n");
    const heading = n.doc.create(null, n.heading.create({ level: 2 }, doc.child(0).content));
    expect(checkWrite(heading, "## Sum $a + b % plus c$ end\n")).not.toBeNull();
  });
});

describe("a ticked box", () => {
  const source = "[x]: /u\n\n- a *b* [c](#h) $m$\n";

  it("next to a definition of `x` is still a box, the item's formatting kept", () => {
    const out = edit(source, (tr, doc) => {
      const at = nodePos(doc, "list_item");
      tr.setNodeMarkup(at, null, { ...(doc.nodeAt(at) as Node).attrs, checked: true });
    });
    expect(out).toBe("[x]: /u\n\n- [x] a *b* [c](#h) $m$\n");
  });

  it("is read before the links of its line", () => {
    const { doc } = parseMarkdown("- [X] done\n\n[X]: https://x.com\n");
    expect(doc.child(0).child(0).attrs.checked).toBe(true);
    expect(doc.child(0).child(0).textContent).toBe("done");
  });
});

describe("untouched blocks next to an edit", () => {
  it("a quoted item with a lazy comment line keeps its bytes", () => {
    const out = edit("> - x <!--b\n    # c -->\n\nafter\n", (tr, doc) => {
      tr.insert(find(doc, "after") + 5, text("Z"));
    });
    expect(out).toBe("> - x <!--b\n    # c -->\n\nafterZ\n");
  });

  it.each([["9. a_b *c*\n10. c\n    <!--\ninner\n"], ["- a\n  <!--\ninner\n"]])(
    "a list ending in a comment left open keeps its bytes: %j",
    (source) => {
      const out = edit(source, (tr, doc) => {
        tr.insert(find(doc, "inner") + 5, text("Z"));
      });
      expect(out).toBe(source.replace("inner", "innerZ"));
    },
  );

  it("an item typed into keeps its column, and the quote after the list its bytes", () => {
    const out = edit("3) a\n4)   > q\n\n   > b\n", (tr, doc) => {
      tr.insert(nodePos(doc, "paragraph", 1) + 1, text("x"));
    });
    expect(out).toBe("3) a\n4)   x\n     > q\n\n   > b\n");
  });

  it("the rule opening the file stays `---` when a new one would close a frontmatter", () => {
    const out = edit("---\n\ntext\n", (tr, doc) => {
      tr.insert(doc.content.size, n.horizontal_rule.create());
    });
    expect(out).toBe("---\n\ntext\n\n***\n");
  });

  it("a paragraph after two byte order marks keeps the second one", () => {
    const out = edit("\uFEFF\uFEFFa\n\nb\n", (tr, doc) => {
      tr.insert(find(doc, "b") + 1, text("Z"));
    });
    expect(out).toBe("\uFEFF\uFEFFa\n\nbZ\n");
  });

  it("a heading keeps its bytes when a paragraph moved next to it would define its label", () => {
    const out = edit("# Head *a* [ref][r1]\n\n> [!NOTE]\n> [r1]: http://x\n", (tr, doc) => {
      const quote = topPos(doc, 1);
      const moved = doc.child(1).child(0);
      tr.delete(quote + 1, quote + 1 + moved.nodeSize).insert(quote, moved);
    });
    expect(out.startsWith("# Head *a* [ref][r1]\n\n")).toBe(true);
  });

  it("an image and a link with brackets in their text keep them unescaped", () => {
    const source = "![alt [x]](two.png) and [link [y]](u) text\n";
    const out = edit(source, (tr, doc) => {
      tr.insert(find(doc, "text") + 4, text("!"));
    });
    expect(out).toBe("![alt [x]](two.png) and [link [y]](u) text!\n");
  });
});

describe("a vertical tab at the edge of a cell", () => {
  it("is dropped as the table trims it, never written as a reference to U+FFFD", () => {
    const out = edit("| a | b |\n|---|---|\n| c | d |\n", (tr, doc) => {
      tr.insert(find(doc, "c"), text("\u000b"));
    });
    expect(out).toBe("| a | b |\n|---|---|\n| c | d |\n");
  });
});

describe("text typed right after a link with formatting inside it", () => {
  /** Types `typed` after `word`, with the marks there but the link. */
  const typeAfter = (source: string, word: string, typed: string) =>
    edit(source, (tr, doc) => {
      const at = find(doc, word) + word.length;
      const marks = doc
        .resolve(at)
        .marks()
        .filter((mark) => mark.type !== m.link);
      tr.insert(at, text(typed, marks));
    });

  it.each([
    ["see [**docs**](/u) end", "see [**docs**](/u)**x** end"],
    ["see [_docs_](/u) end", "see [_docs_](/u)_x_ end"],
    ["see **[docs](/u)** end", "see **[docs](/u)x** end"],
  ])("leaves the link of %j as written", (source, expected) => {
    expect(typeAfter(source, "docs", "x")).toBe(expected);
  });

  it.each([
    "Known result<sup>[1](#r1),[2](#r2)</sup> holds.\n",
    "Press <kbd>[Ctrl](#k)+[C](#k)</kbd> now.\n",
    "Both **[a](/u)b** and _[c](/u)d_ here.\n",
  ])("leaves formatting that opens with a link and runs on as it was: %j", (source) => {
    const last = source.trimEnd().split(" ").at(-1) as string;
    expect(typeAfter(source, last, "s")).toBe(source.replace(last, `${last}s`));
  });

  it("takes the formatting out of the link when it could not open again after it", () => {
    expect(typeAfter("see [**docs**](/u) end", "docs", " more")).toBe(
      "see **[docs](/u) more** end",
    );
  });
});

describe("a new item in a loose list", () => {
  it("between items with no blank line has none either", () => {
    const out = edit("- a\n- b\n\n- c\n", (tr, doc) => {
      tr.insert(nodePos(doc, "list_item", 1), item(paragraph("x")));
    });
    expect(out).toBe("- a\n- x\n- b\n\n- c\n");
  });

  it("after the last item is set apart as the item before it was", () => {
    const out = edit("- a\n\n- b\n- c\n", (tr, doc) => {
      const list = doc.child(0);
      tr.insert(list.nodeSize - 1, item(paragraph("x")));
    });
    expect(out).toBe("- a\n\n- b\n- c\n- x\n");
  });

  it("nested under an item with one block takes no blank line", () => {
    const out = edit("- one\n\n- two\n- three\n", (tr, doc) => {
      const at = nodePos(doc, "list_item", 2);
      tr.insert(at + (doc.nodeAt(at) as Node).nodeSize - 1, bullets(item(paragraph("four"))));
    });
    expect(out).toBe("- one\n\n- two\n- three\n  - four\n");
  });
});

describe("a loose list that loses its only loose item", () => {
  it("keeps it loose with one blank line where the item was", () => {
    const out = edit("- a\n- b\n- c\n- d\n    \n    para\n- e\n- f\n", (tr, doc) => {
      const at = nodePos(doc, "list_item", 3);
      tr.delete(at, at + (doc.nodeAt(at) as Node).nodeSize);
    });
    expect(out).toBe("- a\n- b\n- c\n\n- e\n- f\n");
  });

  it("keeps it loose with one blank line before its last item when that item was the last", () => {
    const out = edit("- a\n- b\n- c\n- d\n\n  para\n", (tr, doc) => {
      const at = nodePos(doc, "list_item", 3);
      tr.delete(at, at + (doc.nodeAt(at) as Node).nodeSize);
    });
    expect(out).toBe("- a\n- b\n\n- c\n");
  });
});

describe("a list written in the canonical style", () => {
  it("numbers its items in sequence", () => {
    const out = edit("- Freeze\n- Run:\n\n  ```sh\n  pnpm test\n  ```\n- Tag\n", (tr, doc) => {
      const list = doc.child(0);
      tr.replaceWith(0, list.nodeSize, n.ordered_list.create({ tight: true }, list.content));
    });
    expect(out).toBe("1. Freeze\n2. Run:\n   ```sh\n   pnpm test\n   ```\n3. Tag\n");
  });
});

describe("what writes nothing", () => {
  it("after a quote ending a nested item does not let the next paragraph into the quote", () => {
    const nested = bullets(
      item(paragraph("b"), n.blockquote.create(null, paragraph("q")), paragraph()),
    );
    expect(fresh(bullets(item(paragraph("a"), nested, paragraph("c"))))).toBe(
      "- a\n  - b\n    > q\n    >\n  c\n",
    );
  });

  it("a paragraph of inline math with no TeX is not expected back", () => {
    const empty = n.paragraph.create(null, n.math_inline.create({ tex: "" }));
    expect(expectedReading(empty, new Set())).toBeNull();
    expect(fresh(paragraph("a"), empty, paragraph("b"))).toBe("a\n\nb\n");
  });

  it("a tab whose escape means nothing is not expected back", () => {
    const tab = n.paragraph.create(null, text("\t", [m.literal.create({ src: "\\\t" })]));
    expect(fresh(paragraph("a"), tab, paragraph("b"))).toBe("a\n\nb\n");
  });
});

describe("formatting around a tag around a line break", () => {
  it.each(["strike", "em", "strong"])(
    "%s right after a letter keeps the rest of the paragraph's",
    (name) => {
      const mark = (m as Record<string, typeof m.em>)[name] as typeof m.em;
      const sub = m.html_tag.create({ tag: "sub", open: "<sub>", close: "</sub>" });
      const out = fresh(
        n.paragraph.create(null, [
          text("b", [m.strong.create()]),
          text(" par"),
          n.soft_break.create(null, null, [mark.create(), sub]),
          text("ab", [mark.create()]),
        ]),
      );
      expect(out.startsWith("**b** par<sub>\n</sub>")).toBe(true);
    },
  );
});

describe("letters written back as references", () => {
  /** A paragraph of `size` characters where every emphasis needs one. */
  function paragraph(size: number): Node {
    const em = m.em.create();
    const content: Node[] = [];
    for (let i = 0; i * 6 < size; i++)
      content.push(text(`x${i % 10}`), text("(y)", [em]), text(" "));
    return n.doc.create(null, n.paragraph.create(null, content));
  }

  it("take time in proportion to the paragraph, not to its square", () => {
    const { source } = parseMarkdown("");
    const sizes = [6_250, 50_000].map((size) => ({ doc: paragraph(size), best: Infinity }));
    // The fastest of several runs taken in turns: a busy machine only makes runs slower.
    for (let run = 0; run < 8; run++) {
      for (const size of sizes) {
        const start = performance.now();
        serializeMarkdown(size.doc, source);
        size.best = Math.min(size.best, performance.now() - start);
      }
    }
    const [short, long] = sizes.map(({ best }) => best) as [number, number];
    // Eight times the text: about 8, and 64 if it grew with the square.
    expect(long / short).toBeLessThan(28);
  });
});
