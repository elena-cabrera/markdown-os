import type { Node } from "prosemirror-model";
import { describe, expect, it } from "vitest";
import { parseMarkdown, sameContent, toMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { random } from "./fuzz/random.ts";
import { corpusFiles, specExamples, withoutSids } from "./helpers.ts";

const {
  doc: docType,
  paragraph,
  heading,
  table,
  table_row,
  table_cell,
  table_header,
} = schema.nodes;

/** Writes `doc` from scratch, as if every block had been created in the editor. */
function rewrite(doc: Node): string {
  return toMarkdown(withoutSids(doc));
}

function reparses(doc: Node): boolean {
  return sameContent(parseMarkdown(rewrite(doc)).doc, doc);
}

describe("parse(serialize(doc)) has the same content", () => {
  it.each(corpusFiles().map((file) => [file.name, file.text]))("corpus %s", (_name, text) => {
    const { doc } = parseMarkdown(text);
    expect(reparses(doc)).toBe(true);
  });

  it("CommonMark and GFM spec examples and the v1 construct matrix", () => {
    const failures = specExamples().filter((sample) => !reparses(parseMarkdown(sample.text).doc));
    expect(failures.map((sample) => sample.name)).toEqual([]);
  });

  it("a rewrite is a fixed point", () => {
    const failures = specExamples().filter((sample) => {
      const once = rewrite(parseMarkdown(sample.text).doc);
      return rewrite(parseMarkdown(once).doc) !== once;
    });
    expect(failures.map((sample) => sample.name)).toEqual([]);
  });
});

function textDoc(text: string, kind: "paragraph" | "heading" | "cell"): Node {
  const content = text ? schema.text(text) : null;
  if (kind === "paragraph") return docType.create(null, paragraph.create(null, content));
  if (kind === "heading") return docType.create(null, heading.create({ level: 2 }, content));
  const header = table_row.create(null, table_header.create(null, schema.text("h")));
  return docType.create(
    null,
    table.create(null, [header, table_row.create(null, table_cell.create(null, content))]),
  );
}

describe("plain text is escaped only when needed", () => {
  it.each([
    "snake_case",
    "a * b",
    "costs $5",
    "costs $5 and $10 today",
    "2.0",
    "#hashtag",
    "a < b > c",
    "1+1=2",
    "e-mail",
    "C# and F#",
    "x_1 and y_2",
    "50% off!",
    "a ~ b",
    "path/to/file.md",
    "[]",
    "(a) [b] {c}",
    ":smile:",
    "x^2",
  ])("%j", (text) => {
    expect(rewrite(textDoc(text, "paragraph"))).toBe(`${text}\n`);
  });

  it.each([
    ["*not em*", "\\*not em\\*"],
    ["__init__", "\\_\\_init\\_\\_"],
    ["# not a heading", "\\# not a heading"],
    ["- not a list", "\\- not a list"],
    ["1. not a list", "1\\. not a list"],
    ["> not a quote", "\\> not a quote"],
    ["`code`", "\\`code\\`"],
    ["$x$", "\\$x\\$"],
    ["[link](url)", "\\[link\\](url)"],
    ["<b>tag</b>", "\\<b>tag\\</b>"],
    ["&copy;", "\\&copy;"],
    ["back\\slash", "back\\slash"],
    ["back\\*", "back\\\\*"],
    ["~~strike~~", "\\~\\~strike\\~\\~"],
  ])("%j becomes %j", (text, expected) => {
    expect(rewrite(textDoc(text, "paragraph"))).toBe(`${expected}\n`);
    expect(reparses(textDoc(text, "paragraph"))).toBe(true);
  });

  it("random syntax-heavy text survives in paragraphs, headings and cells (seeded)", () => {
    const pieces = [
      ..."*_`$[]()!<>&#\\|~-+=:.1 a",
      "http://",
      "www.",
      "@x.io",
      "&amp;",
      "    ",
      "\t",
      "  ",
    ];
    const next = random(42);
    const failures: string[] = [];
    for (let run = 0; run < 600; run++) {
      let text = "";
      const length = 1 + Math.floor(next() * 16);
      for (let i = 0; i < length; i++) text += pieces[Math.floor(next() * pieces.length)];
      for (const kind of ["paragraph", "heading", "cell"] as const) {
        if (!reparses(textDoc(text, kind))) failures.push(`${kind}: ${JSON.stringify(text)}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
