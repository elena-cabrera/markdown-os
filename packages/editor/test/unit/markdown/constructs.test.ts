import type { Node } from "prosemirror-model";
import { describe, expect, it } from "vitest";
import { parseMarkdown, toMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { find, open } from "./helpers.ts";

/**
 * The constructs of analysis/01-editor-core.md §3.2. Each is edited next to or inside the
 * construct: the output must be the input with exactly that insertion, so the construct's own
 * style survives a rewrite of its block.
 */
const EDITED: [name: string, text: string, after: string][] = [
  ["setext heading", "Title\n=====\n\nSub\n---\n", "Title"],
  ["closing hashes", "## Head ##\n", "Head"],
  ["* and + bullets", "* a\n* b\n\n+ c\n", "b"],
  ["1) ordered", "1) a\n2) b\n", "b"],
  ["underscore em and strong", "_em_ and __b__ z\n", "z"],
  ["star em next to a word", "a*b*c z\n", "z"],
  ["single-tilde strike", "~s~ and ~~t~~ z\n", "z"],
  ["code span padding", "`` `x` `` and ` y ` z\n", "z"],
  ["backslash hard break", "a\\\nb\n", "b"],
  ["two-space hard break", "a  \nb\n", "b"],
  ["soft break", "a\nb\nc\n", "b"],
  ["table delimiter padding", "|a|b|\n|-|:-:|\n|x|y|\n", "x"],
  ["tilde fence", "~~~\ncode\n~~~\n", "code"],
  ["indented code", "    code\n    more\n", "code"],
  ["fence without language", "```\nx\n```\n", "x"],
  ["fence info string", '```js title="a.js" {1,2}\nx\n```\n', "x"],
  ["fence containing a fence", "````md\n```js\nx\n```\n````\n", "x"],
  ["inline math", "an $x^2$ z\n", "z"],
  ["dollars that are money", "costs $5 and $10 today\n", "today"],
  ["escaped dollars", "price \\$5 and \\$6 z\n", "z"],
  ["link with angle destination", "[l](<a b>) z\n", "z"],
  ["link with title", '[l](/u "t") z\n', "z"],
  ["reference links", "[l][r], [r][] and [r] z\n\n[r]: /u\n", "z"],
  ["reference image", "![i][r] z\n\n[r]: /u\n", "z"],
  ["autolinks and bare links", "<https://a.b> www.c.d e@f.gh z\n", "z"],
  ["entities", "&copy; &#169; &lt;tag&gt; z\n", "z"],
  ["escapes", "snake\\_case \\[x\\] a \\* b z\n", "z"],
  ["text that needs no escapes", "snake_case a * b 2.0 #tag a < b > c :smile: z\n", "z"],
  ["task items with extra spaces", "- [ ]  task\n- [x] done\n", "task"],
  ["alert", "> [!NOTE]\n> body\n", "body"],
  ["html block", "<details><summary>S</summary>\n\nbody\n\n</details>\n", "body"],
  ["inline html", 'a <sub>x</sub> <kbd>K</kbd> <span style="c">s</span> z\n', "z"],
  ["html image with size", '<img width="200" src="a.png"> z\n', "z"],
  ["footnote", "Text[^1] z\n\n[^1]: Note\n", "z"],
  ["comment", "<!-- c -->\n\nz\n", "z"],
  ["nbsp and emoji", "a\u00a0b 😀 z\n", "z"],
  ["consecutive rules", "z\n\n---\n***\n___\n", "z"],
  ["unsafe link stays text", "[x](javascript:alert(1)) z\n", "z"],
];

describe("editing next to a construct keeps how it is written", () => {
  it.each(EDITED)("%s", (_name, text, after) => {
    const { doc, edit, write } = open(text);
    const at = find(doc, after) + after.length;
    const out = write(edit().insert(at, schema.text("Q")).doc);
    const index = text.indexOf(after) + after.length;
    expect(out).toBe(`${text.slice(0, index)}Q${text.slice(index)}`);
  });
});

function types(doc: Node): string[] {
  const out: string[] = [];
  doc.descendants((node) => {
    out.push(node.type.name);
    for (const mark of node.marks) out.push(`${mark.type.name}:${mark.attrs.href ?? ""}`);
  });
  return out;
}

describe("display math keeps its form when its tex changes", () => {
  it.each([
    ["$$x^2$$\n", "$$y$$\n"],
    ["$$\nx\n$$\n", "$$\ny\n$$\n"],
    ["> $$x$$\n", "> $$y$$\n"],
  ])("%j", (text, expected) => {
    const { doc, edit, write } = open(text);
    let pos = -1;
    doc.descendants((node, at) => {
      if (node.type.name === "math_block") pos = at;
    });
    expect(
      write(edit().setNodeMarkup(pos, undefined, { ...doc.nodeAt(pos)?.attrs, tex: "y" }).doc),
    ).toBe(expected);
  });
});

describe("the dialect", () => {
  it("keeps money and escaped dollars as text but reads math", () => {
    expect(types(parseMarkdown("costs $5 and $10 today").doc)).not.toContain("math_inline");
    expect(types(parseMarkdown("\\$x$ and $ y$ and $z $").doc)).not.toContain("math_inline");
    expect(
      types(parseMarkdown("$x$ and $$y$$ and $`z`$").doc).filter((t) => t === "math_inline"),
    ).toHaveLength(3);
  });

  it("does not make links of unsafe schemes but keeps their source", () => {
    for (const href of [
      "javascript:alert(1)",
      "vbscript:x",
      "file:///etc/passwd",
      "data:text/html,x",
    ]) {
      const text = `[x](${href}) <${href}>\n`;
      const { doc } = parseMarkdown(text);
      expect(types(doc).some((t) => t.startsWith("link:"))).toBe(false);
      expect(toMarkdown(doc)).toBe(text);
    }
    expect(types(parseMarkdown("![i](data:image/png;base64,AA)").doc)).toContain("image");
  });

  it("linkifies http, https, www and mailto only", () => {
    const links = (text: string) =>
      types(parseMarkdown(text).doc).filter((t) => t.startsWith("link:"));
    expect(links("see https://a.b and www.example.com and mailto:e@f.gh")).toEqual([
      "link:https://a.b",
      "link:http://www.example.com",
      "link:mailto:e@f.gh",
    ]);
    expect(links("see example.com and ftp://x.y and //z.w")).toEqual([]);
  });

  it("reads alerts, mermaid, footnotes, task items and frontmatter", () => {
    const text =
      "---\na: 1\n---\n> [!WARNING]\n> w\n\n```mermaid\ngraph TD\n```\n\nx[^n]\n\n[^n]: note\n\n- [x] t\n";
    const { doc } = parseMarkdown(text);
    expect(doc.attrs.frontmatter).toBe("---\na: 1\n---");
    expect(doc.child(0).attrs.alert).toBe("warning");
    expect(doc.child(1).type.name).toBe("mermaid");
    expect(types(doc)).toContain("footnote_ref");
    expect(doc.child(3).type.name).toBe("source_block");
    expect(doc.child(4).child(0).attrs.checked).toBe(true);
  });

  it("keeps link reference definitions as source blocks", () => {
    const { doc } = parseMarkdown('[a]: /u "t"\n');
    expect(doc.child(0).type.name).toBe("source_block");
    expect(doc.child(0).attrs.source).toBe('[a]: /u "t"');
  });
});
