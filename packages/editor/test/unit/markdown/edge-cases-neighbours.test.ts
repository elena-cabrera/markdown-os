import { history, undo } from "prosemirror-history";
import type { Mark, Node } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { liftTarget, type Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import { parseMarkdown, serializeMarkdown, toMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { checkWrite } from "./fuzz/oracles.ts";
import { find, open } from "./helpers.ts";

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

/** Lifts the textblock holding `word` out of its parent, as Shift-Tab does. */
function lift(tr: Transform, doc: Node, word: string): void {
  const $at = doc.resolve(find(doc, word));
  const range = $at.blockRange(doc.resolve($at.end()));
  const target = range && liftTarget(range);
  if (!range || target === null || target === undefined) throw new Error("cannot lift");
  tr.lift(range, target);
}

describe("a list where one item changes", () => {
  it("keeps the numbers of the items an edit did not touch", () => {
    const out = edit("1. one\n\n   more one\n2. two\n3. three\n", (tr, doc) => {
      const at = nodePos(doc, "paragraph", 1);
      tr.delete(at, at + (doc.nodeAt(at) as Node).nodeSize);
    });
    expect(out).toBe("1. one\n\n2. two\n\n3. three\n");
  });

  it("keeps the delimiter of the items an edit did not touch", () => {
    const out = edit("5) a\n6)     code\n7) c\n", (tr, doc) => {
      tr.insert(nodePos(doc, "code_block") + 1, text("Z"));
    });
    expect(out).toContain("5) a\n");
    expect(out).toContain("7) c\n");
  });

  it("keeps the marker of a loose list that loses its blank lines", () => {
    const out = edit("+ one\n+ two\n\n    more\n", (tr, doc) => {
      tr.join(nodePos(doc, "paragraph", 2));
    });
    expect(out).toBe("+ one\n\n+ twomore\n");
  });

  it("keeps the markers above an item lifted out of a wide-marker list", () => {
    const out = edit("1.  one\n2.  two\n\n10. ten\n11. eleven\n", (tr, doc) =>
      lift(tr, doc, "ten"),
    );
    expect(out.startsWith("1.  one\n\n2.  two\n\nten\n")).toBe(true);
  });
});

describe("display math", () => {
  it("right under a paragraph stays there when the paragraph is edited", () => {
    const out = edit("Formula:\n$$\nx^2\n$$\n", (tr) => tr.insert(2, text("!")));
    expect(out).toBe("F!ormula:\n$$\nx^2\n$$\n");
  });

  it("added to a tight item leaves the other items as written", () => {
    const out = edit("-   alpha\n-   beta\n-   gamma\n", (tr, doc) => {
      const at = nodePos(doc, "paragraph", 1);
      tr.insert(at + (doc.nodeAt(at) as Node).nodeSize, n.math_block.create({ tex: "x^2" }));
    });
    expect(out).toBe("-   alpha\n-   beta\n    $$\n    x^2\n    $$\n-   gamma\n");
  });
});

describe("definitions next to each other", () => {
  it("an edited definition stays in its group", () => {
    const out = edit("[a]: /one\n[b]: /two\n", (tr, doc) => {
      const at = nodePos(doc, "source_block", 1);
      tr.setNodeMarkup(at, null, { ...(doc.nodeAt(at) as Node).attrs, source: "[b]: /three" });
    });
    expect(out).toBe("[a]: /one\n[b]: /three\n");
  });

  it("an empty list item under a definition in an item stays a list", () => {
    const definition = n.source_block.create({ source: "[r1]: http://x.y", kind: "linkdef" });
    const code = n.code_block.create({ fence: "```" }, text("c"));
    const out = fresh(bullets(item(paragraph("a"), code, definition, bullets(item(paragraph())))));
    expect(out).toBe("- a\n  ```\n  c\n  ```\n  [r1]: http://x.y\n\n  -\n");
  });

  it("a footnote under a list that ends in a quote is not lazy text of the quote", () => {
    const note = n.source_block.create({ source: "[^1]: The note.", kind: "footnote" });
    const quote = n.blockquote.create(null, paragraph("q"));
    const list = bullets(item(paragraph("a"), bullets(item(paragraph("b"), quote)), note));
    const reference = n.paragraph.create(null, [text("x"), n.footnote_ref.create({ label: "1" })]);
    expect(fresh(list, reference)).toBe("- a\n  - b\n    > q\n    >\n  [^1]: The note.\n\nx[^1]\n");
  });

  it("a byte order mark opening a definition's line stays in the definition", () => {
    const source = "[a]:\n\uFEFFb\n\n[a]\n";
    const { doc, write } = open(source);
    expect(write(doc)).toBe(source);
  });
});

describe("a fence left open", () => {
  it("that becomes last in the file does not take the file's blank lines", () => {
    const out = edit("> ~~~\n> a\n\nb\n\n\n", (tr, doc) => {
      const quote = doc.child(0);
      tr.insert(doc.content.size, quote.child(0));
      tr.delete(0, quote.nodeSize);
    });
    expect(parseMarkdown(out).doc.lastChild?.textContent).toBe("a");
  });

  it("that becomes last in a file with no final newline keeps its blank line", () => {
    const out = edit("> ~~~\n> a\n>\n\nb", (tr, doc) => {
      const quote = doc.child(0);
      tr.insert(doc.content.size, quote);
      tr.delete(0, quote.nodeSize);
    });
    expect(parseMarkdown(out).doc.lastChild?.textContent).toBe("a\n");
  });
});

describe("what markdown cannot write as given", () => {
  it("nested items with empty first lines are not a thematic break", () => {
    const inner = bullets(item(paragraph(), bullets(item(paragraph()))));
    expect(fresh(bullets(item(paragraph(), inner, paragraph("~"))))).toBe("-\n  - -\n  ~\n");
  });

  it("an image source with a line break is written without it", () => {
    const image = n.image.create({
      src: "data:image/png;base64,iVBORw0KGgo\nAAAANSUhEUg",
      alt: "chart",
    });
    expect(toMarkdown(n.doc.create(null, n.paragraph.create(null, [text("see "), image])))).toBe(
      "see ![chart](data:image/png;base64,iVBORw0KGgoAAAANSUhEUg)\n",
    );
  });

  it("an image alt with a blank line keeps it, as references", () => {
    const image = n.image.create({ src: "a.png", alt: "first\n\nsecond" });
    expect(fresh(n.paragraph.create(null, image))).toBe("![first&#10;&#10;second](a.png)\n");
  });

  it.each([
    [-1, "0. a\n"],
    [Number.NaN, "1. a\n"],
    [2.5, "2. a\n"],
    [1234567890, "999999999. a\n"],
  ])("an ordered list starting at %s is written with a start markdown can hold", (start, out) => {
    const list = n.ordered_list.create({ start }, item(paragraph("a")));
    expect(toMarkdown(n.doc.create(null, list))).toBe(out);
  });
});

describe("HTML tags nested both ways", () => {
  const sub = m.html_tag.create({ tag: "sub", open: "<sub>", close: "</sub>" });
  const kbd = m.html_tag.create({ tag: "kbd", open: "<kbd>", close: "</kbd>" });

  it("keep the formatting inside them", () => {
    const em = m.em.create();
    const code = m.code.create();
    const out = fresh(
      n.paragraph.create(null, [
        text("a", [em, sub, kbd, code]),
        text("b", [em, kbd, sub, code]),
        text(" ", [kbd]),
      ]),
    );
    expect(out).toContain("`ab`");
  });

  it("removed from part of a span and put back by undo give back the bytes", () => {
    const source = "Press <kbd><sub>Ctrl</sub></kbd> now\n";
    const parsed = parseMarkdown(source);
    let state = EditorState.create({ doc: parsed.doc, plugins: [history()] });
    const from = find(state.doc, "Ctrl");
    state = state.apply(state.tr.removeMark(from, from + 1, m.html_tag));
    undo(state, (tr) => {
      state = state.apply(tr);
    });
    expect(serializeMarkdown(state.doc, parsed.source)).toBe(source);
  });
});

describe("a block two places from an edit", () => {
  it("stays as written when a heading is lifted out of the list above it", () => {
    const out = edit("-\ta\n\n\t# h\n-\tb\n\n  1) c\n   # d\n", (tr, doc) => lift(tr, doc, "h"));
    expect(out).toContain("1) c\n   # d\n");
  });
});
