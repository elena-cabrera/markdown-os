import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Node } from "prosemirror-model";
import { Transform } from "prosemirror-transform";
import { parseMarkdown, serializeMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";

export const CORPUS = join(import.meta.dirname, "../../corpus");

export interface Sample {
  name: string;
  text: string;
}

/** Every markdown file of the corpus, byte for byte. */
export function corpusFiles(): Sample[] {
  return readdirSync(CORPUS)
    .filter((name) => name.endsWith(".md"))
    .map((name) => ({ name, text: readFileSync(join(CORPUS, name), "utf8") }));
}

/** CommonMark and GFM spec examples plus the v1 construct matrix. */
export function specExamples(): Sample[] {
  const samples: Sample[] = [];
  for (const file of ["commonmark-0.31.2.json", "gfm-0.29.json"]) {
    const examples = JSON.parse(readFileSync(join(CORPUS, "spec", file), "utf8")) as {
      example: number;
      markdown: string;
    }[];
    for (const { example, markdown } of examples)
      samples.push({ name: `${file} #${example}`, text: markdown });
  }
  const cases = JSON.parse(readFileSync(join(CORPUS, "v1-cases.json"), "utf8")) as Record<
    string,
    string
  >;
  for (const [name, text] of Object.entries(cases)) samples.push({ name: `v1 ${name}`, text });
  return samples;
}

/** The same document with every block id removed, as if it had just been created in the editor. */
export function withoutSids(doc: Node): Node {
  return schema.nodeFromJSON(
    JSON.parse(JSON.stringify(doc.toJSON(), (key, value) => (key === "sid" ? null : value))),
  );
}

/** A parsed document with a way to edit it and write it back. */
export function open(text: string) {
  const { doc, source } = parseMarkdown(text);
  return {
    doc,
    source,
    write: (edited: Node) => serializeMarkdown(edited, source),
    edit: () => new Transform(doc),
  };
}

/** Position of the first occurrence of `text` inside a text node. */
export function find(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0) return false;
    const at = node.isText ? (node.text as string).indexOf(text) : -1;
    if (at >= 0) found = pos + at;
    return true;
  });
  if (found < 0) throw new Error(`"${text}" not found`);
  return found;
}

/** Position just before the top-level block `index`. */
export function topPos(doc: Node, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
}

/** Lines that differ between two texts, as the range of changed lines in each. */
export function changedLines(
  before: string,
  after: string,
): { removed: string[]; added: string[] } {
  const a = before.split(/(?<=\n)/);
  const b = after.split(/(?<=\n)/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  return { removed: a.slice(start, a.length - end), added: b.slice(start, b.length - end) };
}

/** Small deterministic PRNG (mulberry32) so fuzz failures can be replayed by seed. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
