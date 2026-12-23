import { readdirSync, readFileSync } from "node:fs";
import type { Node } from "prosemirror-model";
import { describe, expect, it } from "vitest";
import { parseMarkdown, sameContent, toMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { open } from "./helpers.ts";

/** A letter no fixture holds, so taking it out of what is saved gives the original back. */
const TYPED = "\u01c2";

/** The first place between two letters of every textblock, code included. */
function placesToType(doc: Node): number[] {
  const places: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let found = -1;
    node.forEach((child, offset) => {
      const at = child.isText && found < 0 ? (child.text as string).search(/[a-z][a-z]/i) : -1;
      if (at >= 0) found = pos + 1 + offset + at + 1;
    });
    if (found >= 0) places.push(found);
    return false;
  });
  return places;
}

/** What is saved after typing a letter at `at`, without that letter. */
function typedAt({ doc, write, edit }: ReturnType<typeof open>, at: number): string {
  const saved = write(edit().insert(at, schema.text(TYPED, doc.resolve(at).marks())).doc);
  expect(saved.split(TYPED)).toHaveLength(2);
  return saved.replace(TYPED, "");
}

/**
 * What may change on the line typed in: cell padding gives way to the letter, so the columns
 * stay in line, a tab after a `>` becomes the spaces it stands for, and a NUL what it reads as.
 */
function levelled(text: string): string {
  return text
    .replace(/ +(?=\|)|(?<=\|) +/g, " ")
    .replace(/^>\t/gm, ">   ")
    .replaceAll("\0", "\ufffd");
}

describe("typing one letter changes nothing else", () => {
  it.each([
    // Formatting with links, tags, code and addresses inside or around it.
    "**see [docs](u) now** ok",
    "*ab [c](d) e* f",
    "**Press <kbd>Ctrl</kbd> now** ok",
    "~~a [bc](c) d~~",
    "**[ab](b) [c](d)**",
    "***a [bc](c) d* e**",
    "**a [b *c* d](u) e** fg",
    "**ab <u>b *c*</u> d**",
    "**ab `c` [`d`](u) e**",
    "_see [docs](u)_, ok",
    "**bold [x](u)**.",
    "**[ab](c)** and [**ab**](c)",
    "**_ab_** and _**cd**_",
    "~~**ab**~~ **~~cd~~**",
    "<b>**ab**</b> **<b>cd</b>**",
    "**ab https://e.com cd** _www.e.com_ ~~a@b.co~~",
    "**ab <https://e.com> cd** *<a@b.co>*",
    "**https\\://e.com** is not a link",
    // Code spans and mentions as the author wrote them.
    "``static`` and `static ` and ` a`",
    "@preact/signals-core@1.14.5 ab",
    // Indentation, and spaces at the end of a line.
    " one\n two\n   three",
    "- ab\n\n   para\n   more\n- z",
    "- ab\n\n    para\n    more\n- z",
    "1. ab\n    lazy or not\nlazy",
    "> ab\n>   cd\nlazy",
    "one\ntwo \nthree\t\nfour",
    " ```js\n ab\n\n  cd\n ```",
    "- ~~~  js  \n  ab\n  ~~~",
    "\tab\n\n\t\tcd\n    ef\n  \tgh",
    "- x\n\n      ab\n      cd",
    "```md\nab\n```js\n  cd\n```",
    // Line endings of several kinds, and tabs after a `>`.
    "one\rtwo\nthree\n\nx\n",
    "one\r\ntwo\nthree\r\n\nx\n",
    "| ab |\n| - |\r\n| cd |\r| e |\n",
    "> one\n>\ttwo\n>three",
    // Blocks with no blank line between them.
    "| ab |\n| - |\n| b |\n<!-- x -->",
    "| ab |\n| - |\n| b |\n# x",
    "ab\n<!-- x -->\ncd",
    "# ab\ncd\n# ef\n---\n- gh\n# ij",
  ])("%j", (source) => {
    const opened = open(source);
    const places = placesToType(opened.doc);
    expect(places.length).toBeGreaterThan(0);
    for (const at of places) expect(typedAt(opened, at)).toBe(source);
  });

  const corpus = new URL("../../corpus/", import.meta.url);
  it.each(readdirSync(corpus).filter((name) => name.endsWith(".md")))("in %s", (name) => {
    const source = readFileSync(new URL(name, corpus), "utf8");
    const opened = open(source);
    for (const at of placesToType(opened.doc).slice(0, 400)) {
      const saved = typedAt(opened, at);
      if (saved !== source) expect(levelled(saved)).toBe(levelled(source));
    }
  });
});

describe("a document written without its source", () => {
  it.each([
    "**see [docs](u) now**",
    "[x **y**](u)** z** w",
    "[a **b** c *d*](u)",
    "**a <u>b *c*</u> d**",
    "**a <b>x</b> c**",
    "*a **b [c](d) e** f*",
    "**a\n[b](c)\nd**",
    "**[a](b)** [**a**](b)",
    "_www.e.com_ **a@b.co** ~~https://e.com~~",
  ])("keeps where its formatting starts and ends: %j", (source) => {
    const { doc } = parseMarkdown(source);
    const written = toMarkdown(doc);
    expect(written.trimEnd()).toBe(source);
    expect(sameContent(parseMarkdown(written).doc, doc)).toBe(true);
  });
});
