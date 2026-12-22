import { Fragment, type Node } from "prosemirror-model";
import { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import { parseMarkdown, sameContent, serializeMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { random } from "./helpers.ts";

type Rng = () => number;

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

const WORDS = [
  "alpha",
  "beta",
  "snake_case",
  "a * b",
  "$5",
  "x_1",
  "**bold**",
  "_em_",
  "`code`",
  "[l](/u)",
  "<b>t</b>",
  "&amp;",
  "2.0",
  "#tag",
  "\\*",
  "~~s~~",
  "www.example.com",
  "$x$",
];

function words(rng: Rng): string {
  const count = 1 + Math.floor(rng() * 4);
  return Array.from({ length: count }, () => pick(rng, WORDS)).join(" ");
}

/** A random block, possibly nested, as markdown lines (without line endings). */
function block(rng: Rng, depth: number): string[] {
  const kinds = depth < 2 ? 11 : 7;
  switch (Math.floor(rng() * kinds)) {
    case 0:
      return [`${"#".repeat(1 + Math.floor(rng() * 3))} ${words(rng)}`];
    case 1:
      return [words(rng), words(rng)];
    case 2:
      return ["```js", words(rng), "```"];
    case 3:
      return ["| a | b |", "|:--|--:|", `| ${words(rng)} | x |`, "| y | z |"];
    case 4:
      return ["$$", "x^2", "$$"];
    case 5:
      return [pick(rng, ["---", "***", "- - -"])];
    case 6:
      return [words(rng), "===="];
    case 7:
      return block(rng, depth + 1).map((line) => (line ? `> ${line}` : ">"));
    default: {
      const marker = pick(rng, ["-", "*", "+", "1.", "1)"]);
      const items = 1 + Math.floor(rng() * 3);
      const loose = rng() < 0.3;
      const lines: string[] = [];
      for (let i = 0; i < items; i++) {
        const box = marker.length === 1 && rng() < 0.3 ? "[ ] " : "";
        lines.push(`${marker} ${box}${words(rng)}`);
        if (rng() < 0.4) {
          const pad = " ".repeat(marker.length + 1);
          lines.push("", ...block(rng, depth + 1).map((line) => (line ? pad + line : "")));
        }
        if (loose && i < items - 1) lines.push("");
      }
      return lines;
    }
  }
}

function document(rng: Rng): string {
  const eol = rng() < 0.2 ? "\r\n" : "\n";
  const blocks = Array.from({ length: 2 + Math.floor(rng() * 5) }, () => block(rng, 0).join(eol));
  return blocks.join(eol + eol) + (rng() < 0.8 ? eol : "");
}

function textPositions(doc: Node): { pos: number; end: number; top: number }[] {
  const out: { pos: number; end: number; top: number }[] = [];
  doc.forEach((child, offset, top) => {
    child.descendants((node, pos) => {
      if (node.isText)
        out.push({ pos: offset + 1 + pos, end: offset + 1 + pos + node.nodeSize, top });
    });
  });
  return out;
}

function topPos(doc: Node, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
}

/** A random edit; `top` is the only top-level block it may touch, or -1 when it moves blocks. */
function randomEdit(rng: Rng, doc: Node): { tr: Transform; top: number } {
  const tr = new Transform(doc);
  const texts = textPositions(doc);
  const choice = Math.floor(rng() * 6);
  if (choice < 3 && texts.length) {
    const { pos, end, top } = pick(rng, texts);
    const at = pos + Math.floor(rng() * (end - pos));
    if (choice === 0)
      tr.insert(at, schema.text(pick(rng, ["q", " ", "*", "_", "$", "|", "1. ", "#"])));
    else if (choice === 1 && end - at > 1) tr.delete(at, at + 1);
    // Bold over whitespace alone next to punctuation cannot be written in markdown at all.
    else if (/\w/.test(doc.textBetween(pos, end)))
      tr.addMark(pos, end, schema.marks.strong.create({ markup: "**" }));
    return { tr, top };
  }
  const index = Math.floor(rng() * doc.childCount);
  if (choice === 3 && doc.childCount > 1) tr.delete(topPos(doc, index), topPos(doc, index + 1));
  else if (choice === 4)
    tr.insert(topPos(doc, Math.floor(rng() * (doc.childCount + 1))), doc.child(index));
  else {
    const target = Math.floor(rng() * doc.childCount);
    tr.delete(topPos(doc, index), topPos(doc, index + 1));
    tr.insert(topPos(tr.doc, Math.min(target, tr.doc.childCount)), doc.child(index));
  }
  return { tr, top: -1 };
}

/** Empty top-level paragraphs are not written (the editor's spacers); the rest must survive. */
function written(doc: Node): Node {
  const blocks: Node[] = [];
  doc.forEach((child) => {
    if (child.type.name !== "paragraph" || child.content.size > 0) blocks.push(child);
  });
  return doc.copy(Fragment.from(blocks.length ? blocks : [schema.nodes.paragraph.create()]));
}

describe("generated documents with random edits (seeded)", () => {
  it("round trip, local edits, readable output and exact revert", () => {
    const rng = random(7);
    const failures: string[] = [];
    for (let run = 0; run < 300; run++) {
      const text = document(rng);
      const { doc, source } = parseMarkdown(text);
      if (serializeMarkdown(doc, source) !== text) {
        failures.push(`round trip: ${JSON.stringify(text)}`);
        continue;
      }
      for (let edit = 0; edit < 4; edit++) {
        const { tr, top } = randomEdit(rng, doc);
        const out = serializeMarkdown(tr.doc, source);
        const label = `${JSON.stringify(text)} edit ${run}.${edit}`;
        if (!sameContent(parseMarkdown(out).doc, written(tr.doc)))
          failures.push(`content: ${label} -> ${JSON.stringify(out)}`);
        if (top >= 0) {
          const record = source.top[top];
          const before = record ? source.lines.slice(0, record.start) : "";
          const after = record ? source.lines.slice(record.end, source.lines.count) : "";
          if (
            !out.startsWith(before) ||
            !(out.endsWith(after) || `${out}${source.lines.eol}`.endsWith(after))
          ) {
            failures.push(`locality: ${label} -> ${JSON.stringify(out)}`);
          }
        }
        let undo = tr.doc;
        for (let i = tr.steps.length - 1; i >= 0; i--) {
          undo = (tr.steps[i]?.invert(tr.docs[i] as Node).apply(undo).doc ?? undo) as Node;
        }
        if (serializeMarkdown(undo, source) !== text) failures.push(`revert: ${label}`);
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
  });
});
