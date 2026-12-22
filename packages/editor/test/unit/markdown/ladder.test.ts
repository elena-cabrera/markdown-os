/**
 * The last step of the serializer's ladder (see `settle`) writes a block as plain text in the
 * canonical style. It is never checked against the parser when it is used, so it must be right
 * by construction: here it is forced on every block of the corpus, the spec examples and
 * generated documents, which must read back as what it says it keeps, with all their text.
 */
import type { Node } from "prosemirror-model";
import { describe, expect, it } from "vitest";
import { canonicalMarkdown, freeMarker } from "../../../src/markdown/canonical.ts";
import { parseMarkdown } from "../../../src/markdown/index.ts";
import { expectedReading, footnoteLabels, readsAs } from "../../../src/markdown/reading.ts";
import type { ParseEnv } from "../../../src/markdown/source.ts";
import { schema } from "../../../src/schema.ts";
import { schemaDocument } from "./fuzz/documents.ts";
import { grammarDocument } from "./fuzz/markdown.ts";
import { visibleText } from "./fuzz/oracles.ts";
import { random } from "./fuzz/random.ts";
import { corpusFiles, specExamples } from "./helpers.ts";

/** `doc` with every top-level block forced to the last step, and what that must read as. */
function plainDocument(doc: Node, env: ParseEnv): { markdown: string; expected: Node[] } {
  const notes = footnoteLabels(doc);
  const parts: string[] = [];
  const expected: Node[] = [];
  let prev: Node | null = null;
  let prevMarker: string | null = null;
  doc.forEach((block) => {
    const avoid = prev?.type === block.type ? [prevMarker] : [];
    const marker = block.type.name.endsWith("_list") ? freeMarker(block, avoid) : null;
    const { markdown, node } = canonicalMarkdown(block, marker, { env, notes, plain: true });
    const reading = expectedReading(node, notes);
    if (markdown === null || !reading) return;
    parts.push(markdown);
    expected.push(reading);
    prev = block;
    prevMarker = marker;
  });
  return { markdown: `${parts.join("\n\n")}\n`, expected };
}

/** Labels of the documents whose plain form does not read back as it should. */
function misread(docs: { name: string; doc: Node; env: ParseEnv }[]): string[] {
  const failures: string[] = [];
  for (const { name, doc, env } of docs) {
    const { markdown, expected } = plainDocument(doc, env);
    const reread = parseMarkdown(markdown, { records: false }).doc;
    const sameText = visibleText(reread).join("\n") === visibleText(doc).join("\n");
    if (!readsAs(markdown, expected, env) || !sameText) failures.push(name);
  }
  return failures;
}

function parsed(name: string, text: string) {
  const { doc, source } = parseMarkdown(text);
  return { name, doc, env: source.env };
}

describe("the last step of the ladder", () => {
  it("reads back as itself for every block of the corpus and the spec examples", () => {
    const samples = [...corpusFiles(), ...specExamples()];
    expect(misread(samples.map(({ name, text }) => parsed(name, text)))).toEqual([]);
  });

  it("reads back as itself for generated documents", () => {
    const rng = random(20261222);
    const docs = [];
    for (let i = 0; i < 300; i++) {
      docs.push({ name: `schema ${i}`, doc: schemaDocument(rng), env: {} });
      docs.push(parsed(`grammar ${i}`, grammarDocument(rng)));
    }
    expect(misread(docs)).toEqual([]);
  });

  it("keeps text that looks like markup as text", () => {
    const text = schema.text("# not a heading *or emphasis* <b>nor a tag</b> [^1]");
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, text));
    expect(misread([{ name: "markup", doc, env: {} }])).toEqual([]);
  });

  it("fences code whose tab-indented fence line would close it inside a quote", () => {
    const code = schema.nodes.code_block.create(
      { info: "", fence: "```" },
      schema.text("a\n\t```\nb"),
    );
    const doc = schema.nodes.doc.create(null, schema.nodes.blockquote.create(null, code));
    expect(misread([{ name: "tab fence", doc, env: {} }])).toEqual([]);
  });
});
