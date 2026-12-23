import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Transform } from "prosemirror-transform";
import { describe, expect, it } from "vitest";
import { parseMarkdown, serializeMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { CORPUS } from "./helpers.ts";

/** About 1 MB of mixed markdown: the 100 KB bench fixture ten times over. */
const ONE_MB = readFileSync(join(CORPUS, "doc-100k.md"), "utf8").repeat(10);

function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
}

function time(run: () => void, times = 7): number {
  run();
  const samples: number[] = [];
  for (let i = 0; i < times; i++) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  return median(samples);
}

describe("performance on 1 MB", () => {
  it("is about a megabyte", () => {
    expect(ONE_MB.length).toBeGreaterThan(1_000_000);
  });

  it("parses in under 120 ms", () => {
    expect(time(() => parseMarkdown(ONE_MB))).toBeLessThan(120);
  });

  it("serializes after one edit in under 5 ms", () => {
    const { doc, source } = parseMarkdown(ONE_MB);
    let middle = -1;
    doc.descendants((node, pos) => {
      if (middle < 0 && node.isText && pos > doc.content.size / 2) middle = pos;
      return middle < 0;
    });
    const edited = new Transform(doc).insert(middle, schema.text("x")).doc;
    let out = "";
    const ms = time(() => {
      out = serializeMarkdown(edited, source);
    });
    expect(out.length).toBe(ONE_MB.length + 1);
    expect(ms).toBeLessThan(5);
  });
});

describe("performance on long paragraphs", () => {
  it("opens and saves a paragraph full of `<` and `[` in under 300 ms", () => {
    for (const unit of ["a < b ", "see [1] "]) {
      const text = `${unit.repeat(20_000)}\n`;
      const ms = time(() => {
        const { doc, source } = parseMarkdown(text);
        const typed = new Transform(doc).insert(2, schema.text("x")).doc;
        serializeMarkdown(typed, source);
      }, 3);
      expect(ms).toBeLessThan(300);
    }
  });

  it("saves a paragraph of words, emphasis and code in time that grows with its length, not its square", () => {
    const saveAfterKeystroke = (units: number) => {
      const { doc, source } = parseMarkdown(`${"w *em* `c` ".repeat(units)}\n`);
      const typed = new Transform(doc).insert(
        Math.floor(doc.content.size / 2),
        schema.text("x"),
      ).doc;
      return time(() => serializeMarkdown(typed, source), 3);
    };
    const short = saveAfterKeystroke(8_000);
    expect(saveAfterKeystroke(32_000) / short).toBeLessThan(8);
  });
});
