import { afterEach, describe, expect, it } from "vitest";
import { clickAfter, type Harness, nextFrame, setup } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

function middle(rect: DOMRect): number {
  return rect.top + rect.height / 2;
}

/** The box of the first line of `text` inside `root`. */
function firstLine(root: Element, text: string): DOMRect {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent?.indexOf(text) ?? -1;
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    return range.getClientRects()[0] as DOMRect;
  }
  throw new Error(`no "${text}"`);
}

describe("layout", () => {
  it("centres a task checkbox on the first line of its text", () => {
    h = setup("- [ ] Water the plants\n- [x] Long task that wraps ".concat("word ".repeat(60)));
    for (const item of h.dom().querySelectorAll("li.md-task")) {
      const box = item.querySelector("input")?.getBoundingClientRect() as DOMRect;
      const line = firstLine(item, item.textContent?.trim().slice(0, 1) ?? "");
      expect(Math.abs(middle(box) - middle(line))).toBeLessThanOrEqual(1);
    }
  });

  it("keeps the table toolbar and handles off the blocks around the table", async () => {
    h = setup(
      "Paragraph above\n\n| head a | head b |\n| - | - |\n| cell c | cell d |\n\nParagraph below",
    );
    await h.editor.preload();
    await clickAfter(h, "cell c");
    await nextFrame();
    await nextFrame();
    const [above, below] = h.dom().querySelectorAll(":scope > p");
    const controls = [
      ...h.mount.querySelectorAll<HTMLElement>(".md-table-toolbar, .md-table-handle"),
    ].filter((el) => el.checkVisibility());
    expect(controls.length).toBeGreaterThan(4);
    for (const control of controls) {
      const box = control.getBoundingClientRect();
      expect(box.bottom, control.className).toBeLessThanOrEqual(
        (below as Element).getBoundingClientRect().top,
      );
      expect(box.top, control.className).toBeGreaterThanOrEqual(
        (above as Element).getBoundingClientRect().bottom,
      );
    }
  });

  it("fits a wide diagram beside its zoom buttons, not under them", async () => {
    h = setup(
      "```mermaid\ngraph LR\n  A[Alpha start node] --> B[Beta middle node] --> C[Gamma node] --> D[Delta node] --> E[Epsilon end node]\n```",
    );
    const svg = () => h.mount.querySelector(".md-mermaid-stage svg");
    await expect.poll(svg, { timeout: 15_000 }).not.toBeNull();
    const diagram = (svg() as Element).getBoundingClientRect();
    const buttons = h.mount.querySelector(".md-zoom-controls")?.getBoundingClientRect() as DOMRect;
    expect(diagram.width).toBeGreaterThan(300);
    expect(diagram.right).toBeLessThanOrEqual(buttons.left);
  });

  it("centres a diagram that fits", async () => {
    h = setup("```mermaid\ngraph LR\n  A --> B\n```");
    const svg = () => h.mount.querySelector(".md-mermaid-stage svg");
    await expect.poll(svg, { timeout: 15_000 }).not.toBeNull();
    const middle = (el: Element) => {
      const { left, right } = el.getBoundingClientRect();
      return (left + right) / 2;
    };
    const canvas = h.mount.querySelector(".md-mermaid-canvas") as Element;
    expect(Math.abs(middle(svg() as Element) - middle(canvas))).toBeLessThanOrEqual(1);
  });
});
