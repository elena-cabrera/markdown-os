import { afterEach, describe, expect, it } from "vitest";
import { clickAfter, clickBefore, type Harness, setup, type } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

/** Tops of the lines the first block is drawn in. */
function lines(selector = ".md-doc > *"): number {
  const range = document.createRange();
  range.selectNodeContents(h.mount.querySelector(selector) as Element);
  const tops = [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.bottom);
  return new Set(tops.map((y) => Math.round(y / 8))).size;
}

describe("a newline inside a paragraph", () => {
  const wrapped = "One line of a file,\nwrapped by hand at a\nfixed width.\n";

  it("reads as a space, so the text fills the page", async () => {
    h = setup(wrapped);
    expect(lines()).toBe(1);
    expect(h.dom().querySelector("p")?.textContent).toBe(
      "One line of a file, wrapped by hand at a fixed width.",
    );
    expect(await h.editor.markdown(h.session)).toBe(wrapped);
  });

  it("is kept when the text around it is edited", async () => {
    h = setup(wrapped);
    await clickAfter(h, "a file,");
    await type("X");
    await clickBefore(h, "wrapped");
    await type("Y");
    expect(await h.editor.markdown(h.session)).toBe(
      "One line of a file,X\nYwrapped by hand at a\nfixed width.\n",
    );
  });

  it("is one step for the arrow keys and one press of Backspace or Delete", async () => {
    h = setup("ab\ncd\nef\n");
    await clickAfter(h, "ab");
    await type("{ArrowRight}1{ArrowLeft}{ArrowLeft}2");
    expect(await h.editor.markdown(h.session)).toBe("ab2\n1cd\nef\n");
    await type("{Delete}");
    expect(await h.editor.markdown(h.session)).toBe("ab21cd\nef\n");
    await clickBefore(h, "ef");
    await type("{Backspace}");
    expect(await h.editor.markdown(h.session)).toBe("ab21cdef\n");
  });

  it("adds no space at the start of a line after a line break", () => {
    h = setup("Jane Doe<br>\nBaker Street<br>\nLondon\n");
    expect(lines()).toBe(3);
    const left = (text: string) => {
      const walker = document.createTreeWalker(h.dom(), NodeFilter.SHOW_TEXT);
      let node = walker.nextNode() as Text;
      while (!node.data.includes(text)) node = walker.nextNode() as Text;
      const range = document.createRange();
      range.selectNode(node);
      return range.getBoundingClientRect().left;
    };
    expect(left("London")).toBeCloseTo(left("Jane"), 0);
  });

  it("does not join lines that end in a line break", () => {
    h = setup("one  \ntwo\\\nthree\n");
    expect(lines()).toBe(3);
  });

  it("is a space for find and for the outline", () => {
    h = setup("A title\nin two lines\n===\n\nsome text,\nwrapped\n");
    expect(h.editor.find("text, wrapped").total).toBe(1);
    expect(h.editor.headings()[0]?.text).toBe("A title in two lines");
  });
});
