import type { Node } from "prosemirror-model";
import { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import {
  parseMarkdown,
  patchFromText,
  serializeMarkdown,
  type TextPatch,
} from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { find } from "./helpers.ts";

function apply(doc: Node, patch: TextPatch): Node {
  const children: Node[] = [];
  doc.forEach((child) => {
    children.push(child);
  });
  children.splice(patch.from, patch.to - patch.from, ...patch.nodes);
  return schema.nodes.doc.create({ frontmatter: patch.frontmatter }, children);
}

const BEFORE =
  "---\na: 1\n---\n# Title\n\n* one\n* two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nend\n";

describe("patchFromText", () => {
  it("replaces only the blocks that differ and keeps the others as they are", () => {
    const { doc } = parseMarkdown(BEFORE);
    const after = BEFORE.replace("* two", "* two!");
    const patch = patchFromText(doc, after);
    expect([patch.from, patch.to, patch.nodes.length]).toEqual([1, 2, 1]);
    const next = apply(doc, patch);
    expect(next.child(0)).toBe(doc.child(0));
    expect(next.child(2)).toBe(doc.child(2));
    expect(serializeMarkdown(next, patch.source)).toBe(after);
  });

  it("gives an empty range when nothing changed", () => {
    const { doc } = parseMarkdown(BEFORE);
    const patch = patchFromText(doc, BEFORE);
    expect([patch.from, patch.to, patch.nodes]).toEqual([doc.childCount, doc.childCount, []]);
    expect(serializeMarkdown(apply(doc, patch), patch.source)).toBe(BEFORE);
  });

  it("reports a new frontmatter", () => {
    const { doc } = parseMarkdown(BEFORE);
    const after = BEFORE.replace("a: 1", "a: 2");
    const patch = patchFromText(doc, after);
    expect(patch.frontmatter).toBe("---\na: 2\n---");
    expect(serializeMarkdown(apply(doc, patch), patch.source)).toBe(after);
  });

  it.each([
    ["insert a block", BEFORE.replace("end\n", "new\n\nend\n")],
    ["delete a block", BEFORE.replace("# Title\n\n", "")],
    ["change line endings", BEFORE.replace(/\n/g, "\r\n")],
    ["change everything", "other\n"],
    ["empty the file", ""],
  ])("serializing the patched document gives the new text: %s", (_name, after) => {
    const { doc } = parseMarkdown(BEFORE);
    const patch = patchFromText(doc, after);
    expect(serializeMarkdown(apply(doc, patch), patch.source)).toBe(after);
  });

  it("an edit made after the patch is still local", () => {
    const { doc } = parseMarkdown(BEFORE);
    const patch = patchFromText(doc, BEFORE.replace("end", "the end"));
    const next = apply(doc, patch);
    const edited = new Transform(next).insert(find(next, "one") + 3, schema.text("!")).doc;
    expect(serializeMarkdown(edited, patch.source)).toBe(
      BEFORE.replace("end", "the end").replace("* one", "* one!"),
    );
  });

  it("does not keep a block that appears twice under the same id", () => {
    const { doc } = parseMarkdown("a\n\nb\n");
    const twice = schema.nodes.doc.create(null, [doc.child(0), doc.child(0), doc.child(1)]);
    const patch = patchFromText(twice, "a\n\na\n\nb\n");
    const next = apply(twice, patch);
    expect(serializeMarkdown(next, patch.source)).toBe("a\n\na\n\nb\n");
  });

  it("takes time in proportion to the blocks kept, not to their square", () => {
    const text = (blocks: number) =>
      Array.from(
        { length: blocks },
        (_, i) => `## Part ${i}\n\nText of part ${i} has words.\n`,
      ).join("\n");
    const sizes = [500, 4000].map((blocks) => {
      const before = text(blocks);
      const middle = `Text of part ${blocks / 2} has`;
      return { doc: parseMarkdown(before).doc, after: before.replace(middle, `${middle} more`) };
    });
    const best = sizes.map(() => Infinity);
    // The fastest of several runs taken in turns: a busy machine only makes runs slower.
    for (let run = 0; run < 6; run++) {
      sizes.forEach(({ doc, after }, i) => {
        const start = performance.now();
        patchFromText(doc, after);
        best[i] = Math.min(best[i] as number, performance.now() - start);
      });
    }
    const [short, long] = best as [number, number];
    // Eight times the blocks: about 8, and 64 if it grew with the square.
    expect(long / short).toBeLessThan(28);
  });
});
