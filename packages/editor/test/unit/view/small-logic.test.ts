import { describe, expect, it } from "vitest";
import { isRichHtml, looksLikeMarkdown } from "../../../src/clipboard/detect.ts";
import { languageName, languageNames } from "../../../src/view/languages.ts";
import { highlightCode, tokensFromHtml } from "../../../src/view/lazy/highlight.ts";
import { isAllowedHref, isExternalHref } from "../../../src/view/urls.ts";

describe("looksLikeMarkdown", () => {
  it.each([
    "# Title",
    "- item\n- item",
    "1. first",
    "> quote",
    "```js\ncode\n```",
    "| a | b |",
    "some **bold** text",
    "a [link](https://x.y)",
    "`code`",
  ])("is true for %j", (text) => {
    expect(looksLikeMarkdown(text)).toBe(true);
  });

  it.each(["Just a sentence.", "price: 5 * 3 = 15", "C# is a language", "-not a list"])(
    "is false for %j",
    (text) => {
      expect(looksLikeMarkdown(text)).toBe(false);
    },
  );
});

describe("isRichHtml", () => {
  it("tells structured HTML from styled spans", () => {
    expect(isRichHtml("<p>Hello <strong>x</strong></p>")).toBe(true);
    expect(isRichHtml('<div><span style="color:red">code</span></div>')).toBe(false);
  });
});

describe("links", () => {
  it("allows relative, http(s) and mailto links", () => {
    for (const href of ["notes.md", "#top", "/a/b", "https://x.y", "HTTP://x", "mailto:a@b.c"])
      expect(isAllowedHref(href)).toBe(true);
  });

  it("refuses script and data schemes, also when hidden with control characters", () => {
    for (const href of [
      "javascript:alert(1)",
      "java\tscript:x",
      " data:text/html,x",
      "file:///etc",
    ])
      expect(isAllowedHref(href)).toBe(false);
  });

  it("opens only absolute links externally", () => {
    expect(isExternalHref("https://x.y")).toBe(true);
    expect(isExternalHref("notes.md")).toBe(false);
  });
});

describe("tokensFromHtml", () => {
  it("maps highlight.js HTML to text ranges with the innermost class", () => {
    const html =
      '<span class="hljs-keyword">const</span> a = <span class="hljs-string">&quot;x<span class="hljs-subst">&amp;</span>&quot;</span>;';
    expect(tokensFromHtml(html)).toEqual([
      { from: 0, to: 5, className: "hljs-keyword" },
      { from: 10, to: 12, className: "hljs-string" },
      { from: 12, to: 13, className: "hljs-subst" },
      { from: 13, to: 14, className: "hljs-string" },
    ]);
  });
});

describe("languageName", () => {
  it("resolves aliases and ignores unknown languages", () => {
    expect(languageName("js")).toBe("javascript");
    expect(languageName("ts {.class}")).toBe("typescript");
    expect(languageName("nonsense")).toBeNull();
    expect(languageName("")).toBeNull();
  });

  it("covers more than 100 languages, each with a grammar that loads", async () => {
    expect(languageNames.length).toBeGreaterThan(100);
    for (const name of languageNames)
      expect(await highlightCode("x = 1", name), name).toBeInstanceOf(Array);
  });
});
