import { EditorState } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import { collectHeadings, slugify, touchesHeadings } from "../../../src/outline/headings.ts";
import { schema } from "../../../src/schema.ts";

const { doc, heading, paragraph, blockquote } = schema.nodes;
const h = (level: number, text: string) =>
  heading.create({ level }, text ? schema.text(text) : null);
const p = (text: string) => paragraph.create(null, schema.text(text));

describe("slugify", () => {
  it("keeps letters of any script, digits, dashes and underscores", () => {
    expect(slugify("Hello, World!")).toBe("hello-world");
    expect(slugify("Café über 2 niños")).toBe("café-über-2-niños");
    expect(slugify("日本語 見出し")).toBe("日本語-見出し");
    expect(slugify("snake_case-and-dash")).toBe("snake_case-and-dash");
  });

  it("names empty headings", () => {
    expect(slugify("  ")).toBe("section");
    expect(slugify("!!!")).toBe("section");
  });
});

describe("collectHeadings", () => {
  it("lists headings in order with unique slugs, including nested ones", () => {
    const d = doc.create(null, [
      h(1, "Intro"),
      p("text"),
      h(2, "Intro"),
      blockquote.create(null, h(3, "Intro")),
      h(2, ""),
    ]);
    const headings = collectHeadings(d);
    expect(headings.map(({ level, slug, text }) => ({ level, slug, text }))).toEqual([
      { level: 1, slug: "intro", text: "Intro" },
      { level: 2, slug: "intro-2", text: "Intro" },
      { level: 3, slug: "intro-3", text: "Intro" },
      { level: 2, slug: "section", text: "" },
    ]);
    for (const item of headings) expect(d.nodeAt(item.pos)?.type).toBe(heading);
  });
});

describe("touchesHeadings", () => {
  const state = EditorState.create({ doc: doc.create(null, [h(1, "Title"), p("body")]) });
  const bodyStart = state.doc.child(0).nodeSize + 1;

  it("is false for typing in a paragraph", () => {
    expect(touchesHeadings(state.tr.insertText("x", bodyStart))).toBe(false);
  });

  it("is true for typing in a heading", () => {
    expect(touchesHeadings(state.tr.insertText("x", 1))).toBe(true);
  });

  it("is true when a paragraph becomes a heading", () => {
    const tr = state.tr.setBlockType(bodyStart, bodyStart, heading, { level: 2 });
    expect(touchesHeadings(tr)).toBe(true);
  });

  it("is true when a heading is deleted", () => {
    expect(touchesHeadings(state.tr.delete(0, state.doc.child(0).nodeSize))).toBe(true);
  });
});
