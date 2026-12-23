import type { Node } from "prosemirror-model";
import type { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import { canonicalMarkdown } from "../../../src/markdown/canonical.ts";
import { parseMarkdown, toMarkdown } from "../../../src/markdown/index.ts";
import { VerifiedWindows } from "../../../src/markdown/settle.ts";
import type { ParseEnv } from "../../../src/markdown/source.ts";
import { schema } from "../../../src/schema.ts";
import { checkWrite } from "./fuzz/oracles.ts";
import { find, open, topPos } from "./helpers.ts";

/** Applies `change` to the parsed `source`, writes the result back and checks what it reads as. */
function edit(source: string, change: (tr: Transform, doc: Node) => void): string {
  const { doc, write, edit } = open(source);
  const tr = edit();
  change(tr, doc);
  const out = write(tr.doc);
  expect(checkWrite(tr.doc, out)).toBeNull();
  return out;
}

/** Position right after the first `word` in a text node. */
function after(doc: Node, word: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    const at = node.isText ? (node.text as string).indexOf(word) : -1;
    if (found < 0 && at >= 0) found = pos + at + word.length;
    return found < 0;
  });
  return found;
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

/** Position inside the deepest last textblock. */
function deepestText(doc: Node): number {
  let last = -1;
  doc.descendants((node, pos) => {
    if (node.isTextblock) last = pos + 1;
    return true;
  });
  return last;
}

const text = (value: string) => schema.text(value);

describe("line endings", () => {
  it("a soft break in a file of lone CRs stays a CR", () => {
    expect(edit("one\rtwo\r\rthree\r", (tr) => tr.insert(1, text("x")))).toBe(
      "xone\rtwo\r\rthree\r",
    );
  });

  it("a line break typed as CRLF takes the file's line ending", () => {
    expect(edit("a\r\rb\r", (tr) => tr.insert(2, text("one\r\ntwo")))).toBe("aone\rtwo\r\rb\r");
  });

  it("a line break in text keeps the spaces that are not markdown's at the next line start", () => {
    const out = edit("Intro text\n\n```\nline one\n\u3000\u3000line two\n```\n", (tr, doc) =>
      tr.delete(6, nodePos(doc, "code_block") + 5),
    );
    expect(out).toBe("Intro one\n\u3000\u3000line two\n");
  });
});

describe("line endings of a block written again", () => {
  const removeLine = (source: string, from: string, to: string) =>
    edit(source, (tr, doc) => tr.delete(find(doc, from), find(doc, to)));

  it("a kept last line keeps its own ending, so a lone CR before it cannot eat the blank line", () => {
    expect(removeLine("# T\n\na\rb\n\n# h\n", "a", "b")).toBe("# T\n\nb\n\n# h\n");
    expect(removeLine("> quote\r> more\n\n```\nx\n```\n", "quote", "more")).toBe(
      "> more\n\n```\nx\n```\n",
    );
  });

  it("the lines after a removed one keep their endings", () => {
    expect(removeLine("> line one\r\n> line two\r\n> three\n", "line one", "line two")).toBe(
      "> line two\r\n> three\n",
    );
    expect(removeLine("    one\r\n    two\r\n    three\r", "one", "two")).toBe(
      "    two\r\n    three\r",
    );
  });

  it("a file that starts with lone CRs keeps the LF endings after the edit", () => {
    expect(removeLine("intro\r\rquote\rmore\n\nnext\nlast\n", "quote", "more")).toBe(
      "intro\r\rmore\n\nnext\nlast\n",
    );
  });

  it("a line inserted in code takes the file's ending and leaves those around it", () => {
    const out = edit("```\r\na\rb\rc\r\n```\r\n", (tr, doc) =>
      tr.insert(after(doc, "b"), text("\nnew")),
    );
    expect(out).toBe("```\r\na\rb\rnew\r\nc\r\n```\r\n");
  });

  it.each([
    ["a\rb\n\r\nc\n", "a\r\r\nc\n"],
    ["- a\r  b\n- c\n", "- a\r- c\n"],
    ["a\rb\n# c\n", "a\r# c\n"],
    ["a\rb\n\rc\n", "a\r\rc\n"],
    ["> a\r> b\n\r\nc\n", "> a\r\r\nc\n"],
  ])("a lone CR that no line feed follows stays in %j", (source, expected) => {
    const out = edit(source, (tr, doc) => tr.delete(after(doc, "a"), after(doc, "b")));
    expect(out).toBe(expected);
  });

  it("a line of code emptied after a lone CR does not join it", () => {
    const out = edit("p\n\n```\nx\ry\nz\n```\n", (tr, doc) =>
      tr.delete(find(doc, "y"), find(doc, "y") + 1),
    );
    expect(out.split(/\r\n|\r|\n/)).toEqual(["p", "", "```", "x", "", "z", "```", ""]);
    expect(out.startsWith("p\n\n```\nx\r")).toBe(true);
  });
});

describe("whitespace markdown keeps", () => {
  it("ideographic spaces opening a paragraph are written as they are", () => {
    const out = edit("\u3000\u3000今天天气很好。\n", (tr, doc) =>
      tr.insert(doc.child(0).nodeSize - 1, text("!")),
    );
    expect(out).toBe("\u3000\u3000今天天气很好。!\n");
  });

  it("a U+FEFF that comes to open the file is written as a reference", () => {
    const out = edit("a\n\n\uFEFF***\n", (tr, doc) => tr.delete(0, doc.child(0).nodeSize));
    expect(out).toBe("&#65279;\\*\\*\\*\n");
  });
});

describe("raw HTML", () => {
  it("a comment left open at the end of the file stays hidden when a block follows it", () => {
    const out = edit("Intro\n\n<!-- TODO: rewrite\n\nsecret draft notes\n", (tr, doc) =>
      tr.insert(doc.content.size, schema.nodes.paragraph.create(null, text("New"))),
    );
    expect(out).toBe("Intro\n\n<!-- TODO: rewrite\n\nsecret draft notes\n-->\n\nNew\n");
  });

  it("an image tag left at the start of a line stays an image", () => {
    const out = edit('Logo: <img src="logo.png" alt="Logo">\n', (tr) => tr.delete(1, 7));
    expect(out).toBe('&#32;<img src="logo.png" alt="Logo">\n');
  });

  it("lines ending in <br> stay as written when the last one is edited", () => {
    const out = edit("Jane Doe<br>\n221B Baker Street<br>\nLondon\n", (tr, doc) =>
      tr.insert(after(doc, "London"), text(", UK")),
    );
    expect(out).toBe("Jane Doe<br>\n221B Baker Street<br>\nLondon, UK\n");
  });

  it("an HTML block reached through a tab in nested quotes holds no list marker", () => {
    const out = edit("> > 1.\ta\n> > \t    1. <br>\n", (tr, doc) =>
      tr.insert(after(doc, "a"), text("x")),
    );
    expect(out).toBe("> > 1.\tax\n> > \t    1. <br>\n");
  });
});

describe("tables", () => {
  it("a row written with fewer cells than the header keeps its cells", () => {
    const out = edit("| a | b | c |\n|---|---|---|\n| short | x |\n", (tr, doc) =>
      tr.insert(after(doc, "short"), text("er")),
    );
    expect(out).toBe("| a | b | c |\n|---|---|---|\n| shorter | x |\n");
  });

  it("a table split off below its header keeps the formatting of its first row", () => {
    const out = edit("| Name | Link |\n|---|---|\n| one | **bold** `code` |\n", (tr, doc) =>
      tr.split(nodePos(doc, "table_row", 1)),
    );
    expect(out).toBe("| Name | Link |\n|---|---|\n\n| one | **bold** `code` |\n| --- | --- |\n");
  });

  it("inline math holding a pipe stays in its cell", () => {
    const out = edit("| event | p |\n| --- | --- |\n| $P(A\\|B)$ given x | 0.5 |\n", (tr, doc) =>
      tr.insert(after(doc, "given x"), text("y")),
    );
    expect(out).toBe("| event | p |\n| --- | --- |\n| $P(A\\|B)$ given xy | 0.5 |\n");
  });
});

describe("blocks next to each other", () => {
  it("indented code after a list it does not reach stays code", () => {
    const out = edit("1.   item\n\n    code\n", (tr) => tr.insert(3, text("!")));
    expect(out).toBe("1.   !item\n\n    code\n");
  });

  it("indented code after a bullet list it does not reach stays code", () => {
    const out = edit("-    item\n\n    code\n", (tr) => tr.insert(3, text("!")));
    expect(out).toBe("-    !item\n\n    code\n");
  });
});

describe("links and references", () => {
  it("a link keeps the quotes of its title", () => {
    for (const [source, typed] of [
      ["[a](u 'single') x\n", "[a](u 'single') x!\n"],
      ["[a](u (paren)) x\n", "[a](u (paren)) x!\n"],
      ["![img](a.png 'single') x\n", "![img](a.png 'single') x!\n"],
    ] as const) {
      expect(edit(source, (tr, doc) => tr.insert(after(doc, " x"), text("!")))).toBe(typed);
    }
  });

  it("a link whose destination changed is written anew", () => {
    const out = edit("[a](u 'single') x\n", (tr, doc) => {
      const mark = doc.child(0).child(0).marks[0] as (typeof doc.marks)[number];
      tr.addMark(1, 2, mark.type.create({ ...mark.attrs, href: "v" }));
    });
    expect(out).toBe('[a](v "single") x\n');
  });

  it("a footnote definition indented by two spaces writes back as it was", () => {
    const source = "See [x][r] and *this*.\n\n  [^1]: Note.\n\n    [r]: /u\n";
    const { doc, write } = open(source);
    expect(write(doc)).toBe(source);
  });

  it("a footnote reference whose definition is gone keeps the rest of the formatting", () => {
    const out = edit(
      "Claim[^1](2019) is **true** and <kbd>K</kbd>.\n\n[^1]: Source.\n",
      (tr, doc) => tr.delete(topPos(doc, 1), doc.content.size),
    );
    expect(out).toBe("Claim\\[\\^1\\](2019) is **true** and <kbd>K</kbd>.\n");
  });

  it("parsing leaves the definitions of the env it is given as they were", () => {
    const env = { references: {}, footnotes: new Set<string>() } as ParseEnv;
    parseMarkdown("[a]: /x\n\n[^n]: note\n", { env });
    expect(env.references).toEqual({});
    expect([...(env.footnotes ?? [])]).toEqual([]);
  });

  it("a backslash that escapes nothing, cut from its digit, does not open a list", () => {
    expect(edit("\\1. no *em*\n", (tr) => tr.delete(1, 2))).toBe("1\\. no *em*\n");
  });
});

describe("limits of the parser", () => {
  it("text past the nesting limit is shown and kept", () => {
    const source = `${"> ".repeat(100)}secret\n`;
    expect(parseMarkdown(source).doc.textContent).toBe("secret");
    const out = edit(source, (tr, doc) => tr.insert(deepestText(doc), text("NEW")));
    expect(out).toBe(`${"> ".repeat(100)}NEWsecret\n`);
  });

  it("text in lists past the nesting limit is shown and kept", () => {
    const levels = Array.from({ length: 50 }, (_, i) => `${"  ".repeat(i)}- level ${i}`);
    const source = `${levels.join("\n")}\n`;
    expect(parseMarkdown(source).doc.textContent).toContain("level 49");
    const out = edit(source, (tr, doc) => tr.insert(deepestText(doc), text("NEW")));
    expect(parseMarkdown(out).doc.textContent).toContain("NEWlevel 49");
  });

  // About 2 s on a fast machine, and longer than the default limit on a CI runner.
  it("a list of 150,000 items is written after an edit", { timeout: 60_000 }, () => {
    const source = "- item\n".repeat(150_000);
    const { edit: start, write } = open(source);
    expect(write(start().insert(3, text("x")).doc)).toBe(`- xitem\n${source.slice(7)}`);
  });

  it("windows known to read right hold no more than about 8 MB of text", () => {
    const windows = new VerifiedWindows();
    const big = "x".repeat(1_000_000);
    for (let i = 0; i < 10; i++) windows.add(`${i}${big}`);
    expect(windows.has(`9${big}`)).toBe(true);
    expect(windows.has(`0${big}`)).toBe(false);
  });
});

describe("edits next to what markdown reads specially", () => {
  it("a line break that took the mark of an escape next to it is written as a break", () => {
    const out = edit("a\\*\\*b\n", (tr) =>
      tr.insert(
        3,
        schema.nodes.hard_break.create(null, null, [schema.marks.literal.create({ src: "\\*" })]),
      ),
    );
    expect(out).toBe("a\\*\\\n\\*b\n");
  });

  it("text typed after a definition leaves the indented line under it as it was", () => {
    const out = edit("[r]: /p\n    foo\n\nb\n", (tr, doc) => tr.insert(find(doc, "b"), text("Z")));
    expect(out).toBe("[r]: /p\n    foo\n\nZb\n");
  });

  it("`$$` typed two blocks under a paragraph that opens with `$$` does not close it", () => {
    const out = edit("$$a\n***\n# b\n", (tr, doc) => tr.insert(after(doc, "b"), text("$$")));
    expect(out).toBe("$$a\n***\n\n# b\\$\\$\n");
  });

  it("a year typed at the start of a wrapped line is not escaped", () => {
    const out = edit("We shipped it in\nthe spring.\n", (tr, doc) =>
      tr.insert(find(doc, "the spring"), text("2024. ")),
    );
    expect(out).toBe("We shipped it in\n2024. the spring.\n");
  });

  it("a URL does not run on through a backtick that opens a code span", () => {
    const paragraph = parseMarkdown("word https://a`be.x/q I ` x\n").doc.child(0);
    expect(paragraph.child(1).text).toBe("https://a");
    expect(paragraph.child(2).marks[0]?.type.name).toBe("code");
  });

  it("a URL typed with a backtick in a link keeps the link", () => {
    const out = edit("word <https://e.x/q> I ` x\n", (tr, doc) => {
      const at = after(doc, "https://");
      tr.insert(at, schema.text("a`b", doc.resolve(at).marks()));
    });
    expect(parseMarkdown(out).doc.child(0).child(1).marks[0]?.type.name).toBe("link");
  });

  it("a formula emptied inside emphasis keeps the emphasis", () => {
    const out = edit("See *the area $x^2$ of* the square.\n", (tr, doc) =>
      tr.setNodeAttribute(nodePos(doc, "math_inline"), "tex", ""),
    );
    expect(out).toBe("See *the area  of* the square.\n");
  });

  it("a footnote reference before `(` in link text does not open a destination", () => {
    const n = schema.nodes;
    const link = schema.marks.link.create({ href: "/u" });
    const doc = n.doc.create(null, [
      n.paragraph.create(null, [
        n.footnote_ref.create({ label: "1" }).mark([link]),
        schema.text("(x)", [link]),
      ]),
      n.source_block.create({ kind: "footnote", source: "[^1]: The note." }),
    ]);
    const out = toMarkdown(doc);
    expect(out).toBe("[[^1]\\(x)](/u)\n\n[^1]: The note.\n");
    expect(checkWrite(doc, out)).toBeNull();
  });

  it("an emptied definition or HTML block in an item that opens blank writes nothing", () => {
    const n = schema.nodes;
    for (const empty of [
      n.source_block.create({ kind: "linkdef", source: "" }),
      n.html_block.create({ html: "" }),
    ]) {
      const item = n.list_item.create(null, [
        n.paragraph.create(),
        empty,
        n.paragraph.create(null, text("b")),
      ]);
      const list = n.bullet_list.create(null, item);
      expect(
        canonicalMarkdown(list, "-", { env: {}, notes: new Set(), plain: false }).markdown,
      ).toBe("- b");
    }
  });
});

describe("lines kept as the author wrote them", () => {
  it("a line of spaces in code in a list item keeps its spaces", () => {
    const source =
      "* First\n* Steps:\n\n  ```python\n  def f():\n      a = 1\n      \n      return a\n  ```\n* Third\n";
    const out = edit(source, (tr, doc) => tr.insert(after(doc, "return a"), text(" + 1")));
    expect(out).toBe(source.replace("return a", "return a + 1"));
  });

  it.each([["ab\n\tx\n"], ["> ab\n>\t\tx\n"], ["- ab\n\t\tx\n"]])(
    "a line of %j indented with a tab keeps it when another line changes",
    (source) => {
      const out = edit(source, (tr, doc) => tr.insert(after(doc, "ab"), text("Z")));
      expect(out).toBe(source.replace("ab", "abZ"));
    },
  );

  it("a line indented with a tab and ending in a hard break keeps the tab", () => {
    const out = edit("ab\n\tx  \ncd\n", (tr, doc) => tr.insert(after(doc, "ab"), text("Z")));
    expect(out).toBe("abZ\n\tx  \ncd\n");
  });

  it.each([["  ```\n\t\tx\nab\n  ```\n"], ["  ```\n\t \tx\nab\n  ```\n"]])(
    "a line of fenced code in %j whose tabs the fence's indent only partly takes keeps them",
    (source) => {
      const out = edit(source, (tr, doc) => tr.insert(after(doc, "ab"), text("Z")));
      expect(out).toBe(source.replace("ab", "  abZ"));
    },
  );

  it("a line of fenced code indented with a tab keeps it when another line changes", () => {
    const source = "  ```\n\tx\nab\n  ```\n";
    const out = edit(source, (tr, doc) => tr.insert(after(doc, "ab"), text("Z")));
    expect(out.split("\n").slice(0, 2)).toEqual(["  ```", "\tx"]);
  });

  it("a heading taken to another level keeps its closing hashes and spacing", () => {
    const level = (source: string, to: number) =>
      edit(source, (tr) => tr.setNodeAttribute(0, "level", to));
    expect(level("## Setting up ##\n", 3)).toBe("### Setting up ###\n");
    expect(level("#  Spaced title\n", 2)).toBe("##  Spaced title\n");
  });

  it.each([["[issue tracker]"], ["[issue tracker][]"]])(
    "a reference link %s whose text changes still refers to its definition",
    (link) => {
      const tail = " for bugs.\n\n[issue tracker]: https://example.com/issues\n";
      const out = edit(`Use the ${link}${tail}`, (tr, doc) => {
        const at = after(doc, "issue");
        tr.insert(at, schema.text("s", doc.nodeAt(at - 1)?.marks));
      });
      expect(out).toBe(`Use the [issues tracker][issue tracker]${tail}`);
    },
  );

  it("a definition reached through a tab in nested quotes keeps its own quote", () => {
    const source = "p\n\n> > - a\n> >   \t> [r]: /u\n";
    expect(edit(source, (tr) => tr.insert(2, text("x")))).toBe(source.replace("p", "px"));
  });
});

describe("indentation that is content", () => {
  const listAt = (tr: Transform, pos: number) =>
    tr.insert(
      pos,
      schema.nodes.bullet_list.create(
        null,
        schema.nodes.list_item.create(null, schema.nodes.paragraph.create(null, text("n"))),
      ),
    );
  const listAbove = (tr: Transform) => listAt(tr, 0);

  it("the lines of a <pre> block keep their indentation when the block moves left", () => {
    const out = edit("  - a\n\n    <pre>\n      x\n    </pre>\n\n  b\n", listAbove);
    expect(out).toBe("* n\n\n - a\n\n   <pre>\n     x\n   </pre>\n\n  b\n");
  });

  it("an HTML block that comes under a list keeps the lines under its first", () => {
    const out = edit("- p\n\nq\n\n   <div>\n     x\n   </div>\n", (tr, doc) =>
      tr.delete(topPos(doc, 1), topPos(doc, 2)),
    );
    expect(out).toBe("- p\n\n <div>\n     x\n   </div>\n");
  });

  it("indented code in a footnote keeps its indentation when the footnote moves left", () => {
    const out = edit("x[^1]\n\n  - a\n\n    [^1]: note\n\n            code\n\n  b\n", (tr, doc) =>
      listAt(tr, topPos(doc, 1)),
    );
    expect(out).toBe("x[^1]\n\n* n\n\n - a\n\n   [^1]: note\n\n           code\n\n  b\n");
  });
});

describe("footnotes written anew", () => {
  it("indented code in a footnote in a list item keeps its indentation", () => {
    const n = schema.nodes;
    const note = n.source_block.create({ kind: "footnote", source: "[^1]: note\n\n        code" });
    const list = n.bullet_list.create(
      null,
      n.list_item.create(null, [n.paragraph.create(null, text("a")), note]),
    );
    const { markdown } = canonicalMarkdown(list, "-", {
      env: {},
      notes: new Set(["1"]),
      plain: false,
    });
    expect(markdown).toBe("- a\n  [^1]: note\n\n          code");
  });
});

describe("carriage returns in code", () => {
  it("a CR typed into code is a line break of the file's kind", () => {
    const out = edit("p\r\n\r\n```\r\na\r\n```\r\n", (tr, doc) =>
      tr.insert(after(doc, "a"), text("one\rtwo")),
    );
    expect(out).toBe("p\r\n\r\n```\r\naone\r\ntwo\r\n```\r\n");
  });

  it("a CR in display math is a line break", () => {
    const out = edit("p\n\n$$\na\n$$\n", (tr, doc) =>
      tr.setNodeAttribute(nodePos(doc, "math_block"), "tex", "a\r\nb"),
    );
    expect(out).toBe("p\n\n$$\na\nb\n$$\n");
  });
});

describe("a rule that opens the file", () => {
  it("is written `***` when a line moved out of a list would close a frontmatter", () => {
    const out = edit("---\ntitle: only\n\nlist:\r\n  - a\n\t...\n", (tr, doc) => {
      const at = topPos(doc, 3);
      const list = doc.child(3);
      tr.replaceWith(at, at + list.nodeSize, list.firstChild?.firstChild as Node);
    });
    expect(out).toBe("***\n\ntitle: only\n\nlist:\r\n\na\n...\n");
  });

  it("stays as written when a paragraph above a list item is wrapped in a list", () => {
    const out = edit("---\np\n  - a\n\n  ...\n", (tr, doc) => {
      const at = doc.child(0).nodeSize;
      tr.wrap(tr.doc.resolve(at + 1).blockRange() as never, [
        { type: schema.nodes.bullet_list },
        { type: schema.nodes.list_item },
      ]);
    });
    expect(out).toBe("---\n\n* p\n\n - a\n\n  ...\n");
  });
});
