import { describe, expect, it } from "vitest";
import { parseMarkdown, serializeMarkdown } from "../../../src/markdown/index.ts";
import { random } from "./fuzz/random.ts";
import { corpusFiles, specExamples } from "./helpers.ts";

function roundTrip(text: string): string {
  const { doc, source } = parseMarkdown(text);
  return serializeMarkdown(doc, source);
}

describe("parse then serialize is byte-identical", () => {
  it.each(corpusFiles().map((file) => [file.name, file.text]))("corpus %s", (_name, text) => {
    expect(roundTrip(text)).toBe(text);
  });

  it("CommonMark and GFM spec examples and the v1 construct matrix", () => {
    const failures = specExamples().filter((sample) => roundTrip(sample.text) !== sample.text);
    expect(failures.map((sample) => sample.name)).toEqual([]);
  });

  it.each([
    "",
    " ",
    "\t",
    "\n",
    "\r",
    "\r\n",
    "\n\n\n",
    "\r\r\n\n",
    "\uFEFF",
    "\uFEFF\n",
    "\uFEFF# Title",
    "a",
    "a\n",
    "a\r\nb\rc\nd",
    "\0",
    "a\0b\n",
    "😀\u200b\u00a0é\n",
    "---",
    "---\n",
    "---\na: 1\n---",
    "---\na: 1\n---\n",
    "---\r\na: 1\r\n...\r\n\r\n\r\n",
    "```",
    "```\ncode",
    "~~~\n\n\n",
    "> ",
    ">\n>\n",
    "- ",
    "-\n-\n",
    "1.",
    "- [ ]",
    "|",
    "| a |\n|---|",
    "$$",
    "$$\nx",
    "[x]: /u",
    "[^1]: x",
    "<div>",
    "<!--",
    "  \n\t\n   ",
    "text\n\n\n\n",
    "# H\n\n\n   \n",
    "- a\n\n\n- b\n\n\n",
    "> a\n\n\n> b",
  ])("edge case %j", (text) => {
    expect(roundTrip(text)).toBe(text);
  });

  it("random strings over markdown syntax characters (seeded)", () => {
    const alphabet = [
      ..."#>-*+_`~|$[]()!<>&\\:x 1.\t",
      "\n",
      "\r\n",
      "\r",
      "    ",
      "```",
      "$$",
      "- [ ] ",
      "| a |",
      "\n---\n",
    ];
    const next = random(20261222);
    const failures: string[] = [];
    for (let run = 0; run < 1500; run++) {
      let text = "";
      const length = Math.floor(next() * 60);
      for (let i = 0; i < length; i++) text += alphabet[Math.floor(next() * alphabet.length)];
      if (roundTrip(text) !== text) failures.push(text);
    }
    expect(failures).toEqual([]);
  });
});
