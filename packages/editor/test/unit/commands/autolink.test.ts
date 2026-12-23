import type { Node } from "prosemirror-model";
import { describe, expect, it } from "vitest";
import { removeFormat } from "../../../src/commands/blocks.ts";
import { parseMarkdown } from "../../../src/markdown/index.ts";
import { schema } from "../../../src/schema.ts";
import { Headless } from "./headless.ts";

/** Every link with its text and attributes, in order. */
function links(doc: Node): string[] {
  const found: string[] = [];
  doc.descendants((node) => {
    const link = schema.marks.link.isInSet(node.marks);
    if (link) found.push(`${node.text} ${link.attrs.kind} ${link.attrs.href}`);
  });
  return found;
}

function typedAfter(text: string, at: string, typed: string): Headless {
  const ed = new Headless(text);
  ed.select(ed.find(at));
  ed.type(typed);
  return ed;
}

describe("typed addresses", () => {
  it.each([
    ["https://example.com", "https://example.com bare https://example.com"],
    ["www.example.com", "www.example.com bare http://www.example.com"],
    ["a@b.co", "a@b.co bare mailto:a@b.co"],
  ])("%s becomes the bare link reading gives, and is saved as typed", (address, link) => {
    const ed = typedAfter("Contact:\n", "Contact:", ` ${address}`);
    expect(links(ed.doc)).toEqual([link]);
    expect(ed.save()).toBe(`Contact: ${address}\n`);
  });

  it("the document equals what its own text reads as", () => {
    const ed = typedAfter("x\n", "x", " see (https://e.com/a_(b)), www.c.org. or d@e.io!");
    expect(links(ed.doc)).toEqual(links(parseMarkdown(ed.save()).doc));
    expect(ed.save()).toBe("x see (https://e.com/a_(b)), www.c.org. or d@e.io!\n");
  });

  it("typing on at the end extends the link; punctuation and a space end it", () => {
    const ed = typedAfter("x\n", "x", " https://e.com/pa");
    ed.type("th");
    expect(links(ed.doc)).toEqual(["https://e.com/path bare https://e.com/path"]);
    ed.type(".");
    expect(links(ed.doc)).toEqual(["https://e.com/path bare https://e.com/path"]);
    ed.type(" more");
    expect(ed.save()).toBe("x https://e.com/path. more\n");
  });

  it("deleting part of the address shortens or removes the link", () => {
    const ed = new Headless("x www.e.com/path a@b.co\n");
    ed.dispatch(ed.state.tr.delete(ed.find("/path", true), ed.find("/path")));
    const end = ed.find("b.co");
    ed.dispatch(ed.state.tr.delete(end - 3, end));
    expect(links(ed.doc)).toEqual(["www.e.com bare http://www.e.com"]);
  });

  it("not in code, nor inside another link", () => {
    const code = typedAfter("`code` and [link](https://x.y)\n", "cod", " www.e.com");
    expect(links(code.doc)).toEqual(["link inline https://x.y"]);
    const inLink = typedAfter("[link](https://x.y)\n", "li", " www.e.com ");
    expect(links(inLink.doc)).toEqual(["li www.e.com nk inline https://x.y"]);
    inLink.select(inLink.doc.content.size - 1);
    inLink.type(" www.e.com ");
    expect(links(inLink.doc)).toEqual([
      "li www.e.com nk inline https://x.y",
      "www.e.com bare http://www.e.com",
    ]);
  });

  it("one undo takes back the typing and the link together", () => {
    const ed = new Headless("Contact:\n");
    ed.dispatch(ed.state.tr.insertText(" a@b.co", ed.find("Contact:")));
    expect(links(ed.doc)).toHaveLength(1);
    ed.undo();
    expect(ed.save()).toBe("Contact:\n");
    ed.redo();
    expect(links(ed.doc)).toHaveLength(1);
  });

  it("removing the link keeps it plain until the word is edited again", () => {
    const ed = typedAfter("x\n", "x", " www.e.com");
    ed.select(ed.find("www", true), ed.find(".com"));
    ed.run(removeFormat);
    expect(links(ed.doc)).toEqual([]);
    ed.select(ed.find("x"));
    ed.type("y");
    expect(links(ed.doc)).toEqual([]);
    ed.select(ed.find(".com"));
    ed.type("/a");
    expect(links(ed.doc)).toEqual(["www.e.com/a bare http://www.e.com/a"]);
  });

  it("does not link from undo or redo", () => {
    const ed = new Headless("plain www.e.com text\n");
    ed.select(ed.find("www", true), ed.find(".com"));
    ed.run(removeFormat);
    ed.dispatch(ed.state.tr.insertText("/a", ed.find(".com")));
    expect(links(ed.doc)).toEqual(["www.e.com/a bare http://www.e.com/a"]);
    ed.undo();
    expect(links(ed.doc)).toEqual([]);
    ed.redo();
    expect(links(ed.doc)).toEqual(["www.e.com/a bare http://www.e.com/a"]);
  });

  it("an address after `<` stays text: the file escapes the `<`, and then reading links nothing", () => {
    const ed = typedAfter("Contact:\n", "Contact:", " <a@b.co> or <https://e.com> or e@f.io");
    expect(links(ed.doc)).toEqual(["e@f.io bare mailto:e@f.io"]);
    expect(links(parseMarkdown(ed.save()).doc)).toEqual(links(ed.doc));
  });

  it.each([
    ["bold", "**bold** end\n", "bold", " https://e.com", "**bold https://e.com** end\n"],
    ["italics", "_it_ end\n", "it", " www.e.com", "_it www.e.com_ end\n"],
    ["strikethrough", "~~st~~ end\n", "st", " a@b.co", "~~st a@b.co~~ end\n"],
    ["bold italics", "***x*** end\n", "x", " https://e.com/a", "***x https://e.com/a*** end\n"],
  ])(
    "in %s they are links too, and the formatting stays whole",
    (_kind, text, at, typed, saved) => {
      const ed = typedAfter(text, at, typed);
      expect(ed.save()).toBe(saved);
      expect(links(ed.doc)).toHaveLength(1);
      expect(links(parseMarkdown(saved).doc)).toEqual(links(ed.doc));
    },
  );

  it.each([
    [" _www.e.com_ ok", "Contact: _www.e.com_ ok\n", 1],
    [" *a@b.co* ok", "Contact: *a@b.co* ok\n", 1],
    [" **https://e.com** ok", "Contact: **https://e.com** ok\n", 1],
    [" `a@b.co` ok", "Contact: `a@b.co` ok\n", 0],
  ])(
    "an address closed in a mark by its input rule stays as typed, and the text after is plain: %s",
    (typed, saved, count) => {
      const ed = typedAfter("Contact:\n", "Contact:", typed);
      expect(ed.save()).toBe(saved);
      expect(links(ed.doc)).toHaveLength(count);
      expect(links(parseMarkdown(saved).doc)).toEqual(links(ed.doc));
    },
  );

  it.each([
    " snake_https://e.com ok",
    " 2*https://e.com ok",
    " x \\https://e.com ok",
    " https://e.com/`x` ok",
    " a]https://e.com ok",
    " ~www.e.com~ ok",
  ])("links only what the saved file reads as links: %s", (typed) => {
    const ed = typedAfter("X\n", "X", typed);
    expect(links(ed.doc)).toEqual(links(parseMarkdown(ed.save()).doc));
  });

  it("an address after a character the file may escape stays text, whatever comes later", () => {
    const ed = typedAfter("Some **bold** and *em* here\n", "here", " !www.x.org");
    ed.select(ed.find("and "));
    ed.type(" https://e.comword");
    expect(links(ed.doc)).toEqual(links(parseMarkdown(ed.save()).doc));
  });

  it("typing a space or a period beside an unlinked address leaves it plain", () => {
    const ed = typedAfter("Go\n", "Go", " https://e.com");
    ed.select(ed.find("https", true), ed.find(".com"));
    ed.run(removeFormat);
    ed.select(ed.find(".com"));
    ed.type(". now");
    expect(links(ed.doc)).toEqual([]);
  });

  it("a letter typed inside an address of a very long paragraph saves that letter only", () => {
    const text = `${Array.from({ length: 800 }, (_, i) => `word ${i} at https://ex.com/d${i} ok.`).join(" ")}\n`;
    const ed = typedAfter(text, "https://ex.com/d40", "Z");
    expect(ed.save()).toBe(text.replace("https://ex.com/d40 ", "https://ex.com/d40Z "));
  });

  it.each([
    'Go <a href="/u">see https://x.com/ab here</a> now.\n',
    'Go <a href="/u">see https://x.com/ab</a> now.\n',
  ])("an address inside an HTML anchor stays plain text: %j", (text) => {
    const ed = typedAfter(text, "x.com/a", "Z");
    expect(links(ed.doc)).toEqual([]);
    expect(ed.save()).toBe(text.replace("x.com/a", "x.com/aZ"));
  });
});
