import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import type { FindState, HeadingInfo } from "../../src/types.ts";
import { clickAfter, type Harness, mathRendered, mod, nextFrame, setup, type } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

function longDoc(sections = 40): string {
  const parts: string[] = [];
  for (let s = 1; s <= sections; s++) {
    parts.push(`## Section ${s}`);
    for (let p = 1; p <= 6; p++)
      parts.push(
        `Paragraph ${s}.${p} with some words to wrap across the line, filler filler filler.`,
      );
  }
  parts.push("The last line has the needle.");
  return `${parts.join("\n\n")}\n`;
}

/** Whether `el` is inside the scroll container's visible area. */
function inView(el: Element | null | undefined): boolean {
  if (!el) return false;
  const box = h.mount.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
}

describe("the caret when another document is shown", () => {
  /** What holds the caret: the block, null for none, or the document itself when it is astray. */
  const caretIn = () => {
    const node = getSelection()?.focusNode;
    const element = node instanceof Element ? node : node?.parentElement;
    return element?.closest(".md-doc > *, .md-doc")?.tagName ?? null;
  };
  const docs = { H1: "# Title\n\ntext\n", UL: "- one\n- two\n", P: "text\n\nmore\n" };

  for (const [tag, text] of Object.entries(docs)) {
    it(`goes to the first block (${tag}) of an editor with the focus`, async () => {
      h = setup("");
      await userEvent.click(h.dom());
      h.editor.show(h.editor.createSession(text));
      await nextFrame();
      expect(caretIn()).toBe(tag);
    });

    it(`leaves nothing behind without it, and is in the first block (${tag}) on focus`, async () => {
      h = setup("");
      await userEvent.click(h.dom());
      h.editor.show(null);
      h.editor.show(h.editor.createSession(text));
      await nextFrame();
      expect(document.activeElement).toBe(document.body);
      expect(caretIn()).toBeNull();
      h.dom().focus();
      await expect.poll(caretIn).toBe(tag);
    });
  }
});

describe("find", () => {
  it("counts matches, marks them and steps through them with scrolling", async () => {
    h = setup(longDoc());
    const state = h.editor.find("filler");
    expect(state).toEqual({ query: "filler", total: 40 * 6 * 3, current: 1 });
    expect(h.mount.querySelectorAll(".md-find-match").length).toBe(40 * 6 * 3);
    const last = h.editor.findStep(-1);
    expect(last.current).toBe(720);
    await expect.poll(() => inView(h.mount.querySelector(".md-find-match.is-current"))).toBe(true);
  });

  it("scrolls to a match far down, past blocks that were never rendered", async () => {
    h = setup(longDoc());
    expect(h.editor.find("needle").total).toBe(1);
    await expect.poll(() => inView(h.mount.querySelector(".md-find-match.is-current"))).toBe(true);
  });

  it("updates the count while typing, without a new search", async () => {
    h = setup("one cat\n\ntwo");
    const events: FindState[] = [];
    h.editor.on("find", (state) => events.push(state));
    h.editor.find("cat");
    await clickAfter(h, "two");
    await type(" cat");
    expect(events.at(-1)).toEqual({ query: "cat", total: 2, current: 1 });
    expect(h.mount.querySelectorAll(".md-find-match").length).toBe(2);
  });

  it("clearing removes the marks", () => {
    h = setup("cat cat");
    h.editor.find("cat");
    h.editor.clearFind();
    expect(h.mount.querySelectorAll(".md-find-match").length).toBe(0);
  });
});

describe("headings", () => {
  it("scrollToHeading brings the heading to the top and headingAtScroll reports it", async () => {
    h = setup(longDoc());
    const headings = h.editor.headings();
    expect(headings).toHaveLength(40);
    expect(headings[29]?.slug).toBe("section-30");
    h.editor.scrollToHeading(headings[29] as HeadingInfo);
    const heading = () =>
      [...h.mount.querySelectorAll("h2")].find((el) => el.textContent === "Section 30");
    await expect
      .poll(
        () =>
          Math.abs(
            (heading()?.getBoundingClientRect().top ?? 1e9) - h.mount.getBoundingClientRect().top,
          ),
        {
          timeout: 4000,
        },
      )
      .toBeLessThan(30);
    expect(h.editor.headingAtScroll()).toBe(29);
  });

  it("the outline event fires for heading changes, not for typing in paragraphs", async () => {
    h = setup("# One\n\ntext");
    const outlines: HeadingInfo[][] = [];
    h.editor.on("headings", (list) => outlines.push(list));
    await clickAfter(h, "text");
    await type(" more");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(outlines).toHaveLength(0);
    await clickAfter(h, "One");
    await type(" two");
    await expect.poll(() => outlines.at(-1)?.[0]?.text, { timeout: 2000 }).toBe("One two");
  });

  it("Mod+click on an anchor link scrolls to its heading", async () => {
    h = setup(`[go](#section-25)\n\n${longDoc()}`);
    const link = h.mount.querySelector("a") as HTMLElement;
    await userEvent.click(link, { modifiers: [mod as "Meta"] });
    const heading = () =>
      [...h.mount.querySelectorAll("h2")].find((el) => el.textContent === "Section 25");
    await expect.poll(() => inView(heading()), { timeout: 4000 }).toBe(true);
  });
});

/** The block at the top of the scroll container and how far it sits from the top. */
function topLine() {
  const box = h.mount.getBoundingClientRect();
  const dom = h.dom().getBoundingClientRect();
  const el = document.elementFromPoint(dom.left + 20, box.top + 30)?.closest(".md-doc > *");
  if (!el) return null;
  return { text: el.textContent, top: el.getBoundingClientRect().top - box.top };
}

describe("sessions", () => {
  it("keep their own undo history and scroll position", async () => {
    h = setup(longDoc());
    const a = h.session;
    const b = h.editor.createSession("other doc");
    await clickAfter(h, "Paragraph 1.1");
    await type("A");
    h.mount.scrollTop = 1500;
    await nextFrame();
    const before = topLine();
    h.editor.show(b);
    await clickAfter(h, "other doc");
    await type("B");
    h.editor.show(a);
    // Off-screen blocks are re-created with estimated heights, so compare what is at the top.
    await expect.poll(() => topLine()?.text).toBe(before?.text);
    expect(Math.abs((topLine()?.top ?? 0) - (before?.top ?? 0))).toBeLessThan(5);
    h.editor.run("undo");
    expect(await h.editor.markdown(a)).toBe(longDoc());
    expect(await h.editor.markdown(b)).toBe("other docB");
  });
});

describe("external changes", () => {
  const text = "hello\n\nmiddle\n\nend\n";

  it("replace only what changed, keep the caret, history and exact text", async () => {
    h = setup(text);
    await clickAfter(h, "hello");
    await type("X");
    const disk = "helloX\n\nmiddle\n\nend changed\n";
    h.editor.applyExternal(h.session, disk);
    expect(await h.editor.markdown(h.session)).toBe(disk);
    await type("Y");
    expect(h.doc().firstChild?.textContent).toBe("helloXY");
    h.editor.run("undo");
    expect(h.doc().firstChild?.textContent).not.toContain("Y");
    expect(h.doc().lastChild?.textContent).toBe("end changed");
  });

  it("keep typing at the caret's place in its paragraph when that paragraph changed", async () => {
    h = setup("All notable changes are here.\n\n## Unreleased\n");
    await clickAfter(h, "are here");
    const disk = "Every notable changes are here.\n\n## Unreleased\n";
    h.editor.applyExternal(h.session, disk);
    await type(" too");
    expect(await h.editor.markdown(h.session)).toBe(
      "Every notable changes are here too.\n\n## Unreleased\n",
    );
  });

  it("keep typing at the caret's place when its paragraph changed at both ends", async () => {
    h = setup("one two three four five\n");
    await clickAfter(h, "three");
    h.editor.applyExternal(h.session, "ONE two three four FIVE\n");
    await type("X");
    expect(await h.editor.markdown(h.session)).toBe("ONE two threeX four FIVE\n");
  });

  it("keep a selection on the same text in a list item", async () => {
    h = setup("- one\n- two words here\n");
    await clickAfter(h, "two");
    await type(
      "{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}",
    );
    h.editor.applyExternal(h.session, "- one, changed\n- the two words here\n");
    await type("X");
    expect(await h.editor.markdown(h.session)).toBe("- one, changed\n- the twoX here\n");
  });

  it("update a session that is not shown", async () => {
    h = setup(text);
    const hidden = h.editor.createSession("a\n\nb\n");
    h.editor.applyExternal(hidden, "a\n\nc\n");
    expect(await h.editor.markdown(hidden)).toBe("a\n\nc\n");
    h.editor.show(hidden);
    expect(h.shape()).toBe('doc(paragraph("a"), paragraph("c"))');
  });

  it("are not undoable and do not emit change", async () => {
    h = setup(text);
    let changes = 0;
    h.editor.on("change", () => changes++);
    h.editor.applyExternal(h.session, "new\n");
    expect(changes).toBe(0);
    h.editor.run("undo");
    expect(await h.editor.markdown(h.session)).toBe("new\n");
  });
});

describe("properties panel", () => {
  const fm = "---\ntitle: Hi\ntags: [a, b]\n---\n\nbody\n";

  function button(label: string, index = 0): HTMLElement {
    const el = h.mount.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`)[index];
    if (!el) throw new Error(`no "${label}"`);
    return el;
  }

  it("shows the properties as rows with value chips", () => {
    h = setup(fm);
    const rows = [...h.mount.querySelectorAll(".md-property")].map((row) => [
      row.querySelector(".md-property-key")?.textContent,
      [...row.querySelectorAll(".md-property-value")].map((chip) => chip.textContent),
    ]);
    expect(rows).toEqual([
      ["title", ["Hi"]],
      ["tags", ["a", "b"]],
    ]);
  });

  it("edits one property, rewriting only its line, undoably", async () => {
    h = setup(fm);
    h.answers.push({ key: "title", value: "Bye" });
    await userEvent.click(button("Edit property"));
    await expect.poll(() => h.editor.markdown(h.session)).toBe(fm.replace("Hi", "Bye"));
    h.editor.run("undo");
    expect(await h.editor.markdown(h.session)).toBe(fm);
  });

  it("adds frontmatter to a document without it and removes it with the last property", async () => {
    h = setup("body\n");
    expect(h.mount.querySelector(".md-properties.is-empty")?.textContent).toContain(
      "No properties",
    );
    h.answers.push({ key: "status", value: "draft" });
    await userEvent.click(button("Add property"));
    await expect.poll(() => h.editor.markdown(h.session)).toBe("---\nstatus: draft\n---\n\nbody\n");
    await userEvent.click(button("Remove property"));
    await expect.poll(() => h.editor.markdown(h.session)).toBe("body\n");
  });
});

describe("links", () => {
  it("a plain click edits the link; Mod+click opens it", async () => {
    h = setup("see [site](https://x.y) now");
    const link = () => h.mount.querySelector("a") as HTMLElement;
    await userEvent.click(link(), { modifiers: [mod as "Meta"] });
    expect(h.opened).toEqual(["https://x.y"]);
    expect(h.dialogs).toHaveLength(0);
    h.answers.push({ href: "https://z.w", text: "site" });
    await userEvent.click(link());
    await expect.poll(() => link().getAttribute("href")).toBe("https://z.w");
    expect(await h.editor.markdown(h.session)).toBe("see [site](https://z.w) now");
  });

  it("shows the pointer cursor only while Mod is held", async () => {
    h = setup("[site](https://x.y)");
    await userEvent.hover(h.mount.querySelector("a") as HTMLElement);
    expect(getComputedStyle(h.mount.querySelector("a") as HTMLElement).cursor).toBe("text");
    await userEvent.keyboard(`{${mod}>}`);
    await expect
      .poll(() => getComputedStyle(h.mount.querySelector("a") as HTMLElement).cursor)
      .toBe("pointer");
    await userEvent.keyboard(`{/${mod}}`);
    await expect
      .poll(() => getComputedStyle(h.mount.querySelector("a") as HTMLElement).cursor)
      .toBe("text");
  });
});

describe("undo", () => {
  it("undoes a mix of typing, commands, tables, blocks and properties back to the original", async () => {
    const original =
      "---\ntitle: T\n---\n\n# Head\n\ntext here\n\n$$\nx\n$$\n\n| a1 | b1 |\n| - | - |\n| c1 | d1 |\n";
    h = setup(original);
    await mathRendered(h);
    await clickAfter(h, "text here");
    await type(" more **bold** ");
    h.editor.run("bulletList");
    h.editor.run("h2");
    h.editor.run("mermaid");
    h.editor.run("horizontalRule");
    // The diagram renders asynchronously and changes the layout: let it settle before clicking.
    await expect
      .poll(() => h.mount.querySelector(".md-mermaid-stage svg"), { timeout: 10_000 })
      .not.toBeNull();
    await clickAfter(h, "d1");
    await type("{Tab}new cell{Enter}");
    await userEvent.click(h.mount.querySelector('[aria-label="Add column right"]') as HTMLElement);
    await userEvent.click(h.mount.querySelector('[aria-label="Remove equation"]') as HTMLElement);
    h.answers.push({ key: "title", value: "Changed" });
    await userEvent.click(h.mount.querySelector('[aria-label="Edit property"]') as HTMLElement);
    await expect.poll(() => h.doc().attrs.frontmatter).toContain("Changed");
    expect(await h.editor.markdown(h.session)).not.toBe(original);
    for (let i = 0; i < 100 && (await h.editor.markdown(h.session)) !== original; i++)
      h.editor.run("undo");
    expect(await h.editor.markdown(h.session)).toBe(original);
  });
});
