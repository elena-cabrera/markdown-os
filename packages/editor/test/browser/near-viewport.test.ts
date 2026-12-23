import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { clickAfter, type Harness, nextFrame, setup } from "./harness.ts";

/**
 * Code highlighting, diagrams, formulas and block buttons are made once a block comes within
 * 800 px of the viewport (`view/visibility.ts`), however it gets there.
 */

let h: Harness | undefined;
afterEach(() => {
  h?.destroy();
  h = undefined;
});

const copyButton = (harness: Harness) =>
  harness.mount.querySelector('.md-code-block [aria-label="Copy code"]');

async function frames(count: number) {
  for (let i = 0; i < count; i++) await nextFrame();
  await new Promise((resolve) => setTimeout(resolve, 50));
}

describe("blocks rendered near the viewport", () => {
  it("renders a block that an edit above it brings near, without a scroll", async () => {
    const items = Array.from({ length: 80 }, (_, i) => `- Item ${i + 1} of the list`);
    h = setup(
      ["# Title", items.join("\n"), "```js\nlet answer = 42\n```", "The end."].join("\n\n"),
    );
    await frames(3);
    expect(copyButton(h)).toBeNull();
    // Deletes items two at a time below the first one: the list shrinks in place, nothing scrolls.
    await clickAfter(h, "Item 1 of the list");
    const deleteTwo = "{Shift>}{ArrowDown}{ArrowDown}{/Shift}{Backspace}";
    await userEvent.keyboard(deleteTwo.repeat(36));
    expect(h.mount.scrollTop).toBe(0);
    const harness = h;
    await expect.poll(() => copyButton(harness)).not.toBeNull();
  });

  it("leaves a block alone that only looked near before the document was laid out", async () => {
    // In Chromium, blocks that `content-visibility` skips start with a placeholder height far
    // below their own: 30 paragraphs of three lines look about 1,300 px tall, not 3,000.
    const words = "Words that fill a paragraph of three lines at this width. ".repeat(5);
    const paragraphs = Array.from({ length: 30 }, (_, i) => `${i} ${words}`);
    h = setup([...paragraphs, "```js\nlet answer = 42\n```"].join("\n\n"));
    await frames(5);
    const block = h.mount.querySelector(".md-code-block") as Element;
    const viewport = h.mount.getBoundingClientRect();
    expect(block.getBoundingClientRect().top - viewport.bottom).toBeGreaterThan(900);
    expect(copyButton(h)).toBeNull();
  });
});
