import { afterEach, describe, expect, it } from "vitest";
import { server, userEvent } from "vitest/browser";
import { isMac } from "../../src/ui/shortcuts.ts";
import { goesToEnd } from "../../src/view/deferred-layout.ts";
import { type Harness, mod, nextFrame, setup } from "./harness.ts";

let h: Harness | undefined;
afterEach(() => {
  h?.destroy();
  h = undefined;
});

const webkit = server.browser === "webkit";

/** A document of `count` paragraphs that ends with a heading and the word `last-<tag>`. */
function long(count: number, tag = "a"): string {
  const body = Array.from(
    { length: count },
    (_, i) => `Paragraph ${i} of ${tag}, long enough to wrap once it is laid out at this width.`,
  );
  return ["# Start", ...body, `## End of ${tag}`, `Words last-${tag}`].join("\n\n");
}

const hidden = (harness: Harness) => harness.dom().querySelectorAll(":scope > .md-deferred").length;
const shown = (harness: Harness) => harness.dom().childElementCount - hidden(harness);

/** Whether `content` is inside the scroll container's visible box. */
function inView(harness: Harness, content: Element | Range): boolean {
  const box = content.getBoundingClientRect();
  const view = harness.mount.getBoundingClientRect();
  return box.height > 0 && box.top >= view.top && box.bottom <= view.bottom;
}

function lastParagraph(harness: Harness): Element {
  const last = harness.dom().lastElementChild;
  if (!last) throw new Error("empty document");
  return last;
}

describe.runIf(webkit)("math fonts", () => {
  // Each web font that arrives makes WebKit style the whole page again.
  it("loads every KaTeX font with the first formula of a long document", async () => {
    h = setup(`$$x^2$$\n\n${long(200)}`);
    await expect
      .poll(() => h?.mount.querySelector(".md-math .katex"), { timeout: 15_000 })
      .not.toBeNull();
    const faces = () => [...document.fonts].filter((face) => face.family.includes("KaTeX"));
    expect(faces().length).toBeGreaterThan(10);
    expect(faces().filter((face) => face.status === "unloaded")).toEqual([]);
  });
});

// The layout of long documents is put off in WebKit only (`view/deferred-layout.ts`).
describe.runIf(webkit)("a long document laid out a part at a time", () => {
  it("lays out the same first part whatever the length, then the rest", async () => {
    h = setup(long(400));
    const short = shown(h);
    h = setup(long(1600));
    expect(shown(h)).toBe(short);
    expect(short).toBeGreaterThan(20);
    expect(short).toBeLessThan(200);
    const harness = h;
    await expect.poll(() => hidden(harness), { timeout: 20_000 }).toBe(0);
    expect(inView(harness, harness.dom().firstElementChild as Element)).toBe(true);
  });

  it("copies the whole document after select all, before it is laid out", async () => {
    h = setup(long(1000));
    expect(hidden(h)).toBeGreaterThan(0);
    h.editor.focus();
    await userEvent.keyboard(`{${mod}>}a{/${mod}}`);
    const transfer = new DataTransfer();
    h.dom().dispatchEvent(
      new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
    expect(transfer.getData("text/plain")).toContain("Words last-a");
  });

  it("finds and shows a match in the part not laid out yet", async () => {
    h = setup(long(1000));
    expect(hidden(h)).toBeGreaterThan(0);
    expect(h.editor.find("last-a").total).toBe(1);
    const harness = h;
    await expect.poll(() => inView(harness, lastParagraph(harness))).toBe(true);
  });

  it("jumps to a heading in the part not laid out yet", async () => {
    h = setup(long(1000));
    expect(hidden(h)).toBeGreaterThan(0);
    const end = h.editor.headings().at(-1);
    if (!end) throw new Error("no heading");
    h.editor.scrollToHeading(end);
    const harness = h;
    const heading = () => harness.dom().querySelector(":scope > h2") as Element;
    await expect.poll(() => inView(harness, heading())).toBe(true);
  });

  it("lays out the rest at once for a jump to the end", async () => {
    h = setup(long(1000));
    expect(hidden(h)).toBeGreaterThan(0);
    h.editor.focus();
    await userEvent.keyboard(isMac ? "{Meta>}{ArrowDown}{/Meta}" : "{Control>}{End}{/Control}");
    expect(hidden(h)).toBe(0);
    const harness = h;
    // Its text: the browser reveals the caret, and the font decides how far the line sticks out.
    const text = document.createRange();
    text.selectNodeContents(lastParagraph(harness));
    await expect.poll(() => inView(harness, text)).toBe(true);
  });

  it("lays out and shows the middle when the scrollbar is dragged into the part not laid out", async () => {
    h = setup(long(1000));
    expect(hidden(h)).toBeGreaterThan(0);
    const harness = h;
    const target = Math.round(harness.mount.scrollHeight * 0.6);
    harness.mount.scrollTop = target;
    await nextFrame();
    await nextFrame();
    expect(Math.abs(harness.mount.scrollTop - target)).toBeLessThan(2);
    const blocks = [...harness.dom().children];
    const index = blocks.findIndex((block) => inView(harness, block));
    expect(index / blocks.length).toBeGreaterThan(0.4);
    expect(index / blocks.length).toBeLessThan(0.8);
  });

  it("keeps a heading it jumped to in place when content above it grows later", async () => {
    h = setup(long(1000).replace("Paragraph 700 ", "## Middle\n\nParagraph 700 "));
    expect(hidden(h)).toBeGreaterThan(0);
    const middle = h.editor.headings().find((heading) => heading.text === "Middle");
    if (!middle) throw new Error("no heading");
    h.editor.scrollToHeading(middle);
    const harness = h;
    const heading = () => harness.dom().querySelector(":scope > h2") as Element;
    // The jump scrolls smoothly: wait until it has stopped.
    let last = -1;
    await expect
      .poll(async () => {
        const top = harness.mount.scrollTop;
        await nextFrame();
        const still = top === last && top === harness.mount.scrollTop;
        last = top;
        return still && inView(harness, heading());
      })
      .toBe(true);
    const top = heading().getBoundingClientRect().top;
    // Like an image far above that arrives: scroll anchoring keeps what is shown in place.
    const style = document.createElement("style");
    style.textContent = ".md-doc > :nth-child(20) { padding-top: 3000px }";
    document.head.append(style);
    try {
      await nextFrame();
      await nextFrame();
      expect(Math.abs(heading().getBoundingClientRect().top - top)).toBeLessThan(2);
    } finally {
      style.remove();
    }
  });

  it("shows a change from disk in the part not laid out yet", async () => {
    h = setup(long(1000));
    expect(hidden(h)).toBeGreaterThan(0);
    h.editor.applyExternal(h.session, long(1000).replace("last-a", "changed-a"));
    expect(hidden(h)).toBe(0);
    expect(lastParagraph(h).textContent).toBe("Words changed-a");
  });

  it("keeps each tab's place, and leaves nothing hidden when tabs change before layout ends", async () => {
    h = setup(long(1000, "a"));
    const first = h.session;
    const harness = h;
    harness.mount.scrollTop = 30_000;
    await nextFrame();
    await nextFrame();
    const blocks = [...harness.dom().children];
    const index = blocks.findIndex((block) => inView(harness, block));
    expect(index).toBeGreaterThan(200);
    const top = (blocks[index] as Element).getBoundingClientRect().top;
    h.editor.show(h.editor.createSession(long(1000, "b")));
    h.editor.show(first);
    await nextFrame();
    const again = harness.dom().children[index] as Element;
    expect(inView(harness, again)).toBe(true);
    expect(Math.abs(again.getBoundingClientRect().top - top)).toBeLessThan(2);
    await expect.poll(() => hidden(harness), { timeout: 20_000 }).toBe(0);
    const empty = [...harness.dom().children].filter(
      (block) => block.getBoundingClientRect().height === 0,
    );
    expect(empty).toEqual([]);
  });
});

describe("keys that go to the end of the document", () => {
  // In a long document they first lay out what is not laid out yet.
  it("are End on macOS and Ctrl+End elsewhere, where End only ends the line", () => {
    const key = (key: string, mods: { ctrlKey?: boolean; metaKey?: boolean } = {}) => ({
      key,
      ctrlKey: false,
      metaKey: false,
      ...mods,
    });
    expect(goesToEnd(key("End"), true)).toBe(true);
    expect(goesToEnd(key("ArrowDown", { metaKey: true }), true)).toBe(true);
    expect(goesToEnd(key("End"), false)).toBe(false);
    expect(goesToEnd(key("End", { ctrlKey: true }), false)).toBe(true);
    expect(goesToEnd(key("ArrowDown", { metaKey: true }), false)).toBe(false);
  });
});
