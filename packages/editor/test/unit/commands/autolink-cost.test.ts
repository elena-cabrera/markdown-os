import { Slice } from "prosemirror-model";
import { describe, expect, it } from "vitest";
import { parseMarkdown, toMarkdown } from "../../../src/markdown/index.ts";
import { md } from "../../../src/markdown/md.ts";
import { Headless } from "./headless.ts";

/**
 * Characters parsed and searched for addresses while `run` runs: what the work grows with.
 * (Looking for an address at a given place reads only as far as it goes.)
 */
function charsRead(run: () => void): number {
  const { match } = md.linkify;
  const { parse } = md;
  let chars = 0;
  md.linkify.match = (text) => {
    chars += text.length;
    return match(text);
  };
  md.parse = (text, env) => {
    chars += text.length;
    return parse.call(md, text, env);
  };
  try {
    run();
  } finally {
    md.linkify.match = match;
    md.parse = parse;
  }
  return chars;
}

/** One line of about `size` characters dense with addresses, formatting, links and code. */
function dense(size: number): { text: string; middle: string } {
  const parts: string[] = [];
  let length = 0;
  for (let i = 0; length < size; i++) {
    const word = [
      `https://example.com/p${i}`,
      `**bold ${i}**`,
      `www.site${i}.org`,
      "_em_",
      `mail${i}@x.io`,
      `[l](https://a.b/${i})`,
      "word",
      "`code`",
    ][i % 8] as string;
    parts.push(word);
    length += word.length + 1;
  }
  const middle = parts[Math.floor(parts.length / 16) * 8] as string;
  return { text: `${parts.join(" ")}\n`, middle };
}

/** One line of about `size` characters of sentences and addresses with no space between. */
function unspaced(size: number): { text: string; middle: string } {
  const parts: string[] = [];
  let length = 0;
  for (let i = 0; length < size; i++) {
    const sentence = `这是一个句子。https://ex.com/p${i}。www.site${i}.org。`;
    parts.push(sentence);
    length += sentence.length;
  }
  const middle = `https://ex.com/p${Math.floor(parts.length / 2)}`;
  return { text: `${parts.join("")}\n`, middle };
}

function typeInAddress(size: number, line = dense): number {
  const { text, middle } = line(size);
  const ed = new Headless(text);
  ed.select(ed.find(middle) - 3);
  return charsRead(() => ed.type("a"));
}

/** The fastest of a few keys typed in an address, in milliseconds. */
function keyTime(size: number, line = dense): number {
  const { text, middle } = line(size);
  const ed = new Headless(text);
  ed.select(ed.find(middle) - 3);
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    ed.type("a");
    times.push(performance.now() - start);
  }
  return Math.min(...times);
}

function paste(size: number): number {
  const pasted = parseMarkdown(dense(size).text, { records: false }).doc;
  const ed = new Headless("start end\n");
  const at = ed.find("start ");
  const tr = ed.state.tr.replace(at, at, new Slice(pasted.content, 1, 1));
  return charsRead(() => ed.dispatch(tr));
}

function write(size: number, line = dense): number {
  const { doc } = parseMarkdown(line(size).text, { records: false });
  return charsRead(() => toMarkdown(doc));
}

describe("the work of linking addresses", () => {
  it("a key typed in an address reads the words around it, not the whole paragraph", () => {
    expect(typeInAddress(16_000) / typeInAddress(2_000)).toBeLessThan(1.5);
  });

  it("pasting a paragraph reads it a bounded number of times", () => {
    expect(paste(8_000) / paste(2_000)).toBeLessThan(6);
  });

  it("writing a line full of addresses grows with the line", () => {
    expect(write(40_000) / write(10_000)).toBeLessThan(6);
  });

  it("in text without spaces, a key typed in an address takes time in step with the paragraph", () => {
    // Every address of the line is checked again, so the work grows with it, but not faster.
    expect(typeInAddress(16_000, unspaced) / typeInAddress(2_000, unspaced)).toBeLessThan(12);
    expect(keyTime(16_000, unspaced) / keyTime(2_000, unspaced)).toBeLessThan(32);
  });

  it("writing a line of addresses without spaces grows with the line", () => {
    expect(write(40_000, unspaced) / write(10_000, unspaced)).toBeLessThan(6);
  });
});
