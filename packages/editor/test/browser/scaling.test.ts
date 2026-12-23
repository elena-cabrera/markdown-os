import { afterEach, describe, expect, it } from "vitest";
import doc1m from "../../../../bench/fixtures/doc-1m.md?raw";
import doc100k from "../../../../bench/fixtures/doc-100k.md?raw";
import { type Harness, nextFrame, setup } from "./harness.ts";

/**
 * Work that opening a document creates, counted rather than timed so that CI can hold it: a
 * long document must cost about the same per block as a short one, and what only matters near
 * the viewport (block buttons, observers) must not grow with the document at all.
 */

let h: Harness | undefined;
afterEach(() => {
  h?.destroy();
  h = undefined;
});

interface Work {
  blocks: number;
  nodes: number;
  listeners: number;
  /** Elements given to an IntersectionObserver, ResizeObserver or MutationObserver. */
  observed: number;
  /** Buttons other than the language labels of code blocks. */
  buttons: number;
  codeBlocks: number;
  languageLabels: number;
  svgs: number;
}

const observers = [IntersectionObserver, ResizeObserver, MutationObserver];

/** Opens `text` and counts what showing it created, after the first frames. */
async function open(text: string): Promise<Work> {
  let listeners = 0;
  let observed = 0;
  const add = EventTarget.prototype.addEventListener;
  const observes = observers.map((type) => type.prototype.observe);
  EventTarget.prototype.addEventListener = function (this: EventTarget, ...args) {
    listeners++;
    return add.apply(this, args as Parameters<typeof add>);
  } as typeof add;
  observers.forEach((type, i) => {
    const observe = observes[i] as (this: unknown, ...args: unknown[]) => void;
    type.prototype.observe = function (this: unknown, ...args: unknown[]) {
      observed++;
      observe.apply(this, args);
    };
  });
  try {
    h = setup(text, 800);
    for (let i = 0; i < 3; i++) await nextFrame();
  } finally {
    EventTarget.prototype.addEventListener = add;
    observers.forEach((type, i) => {
      type.prototype.observe = observes[i] as typeof type.prototype.observe;
    });
  }
  const dom = h.dom();
  const languageLabels = dom.querySelectorAll('button[aria-label="Change language"]').length;
  return {
    blocks: dom.childElementCount,
    nodes: dom.getElementsByTagName("*").length,
    listeners,
    observed,
    buttons: dom.getElementsByTagName("button").length - languageLabels,
    codeBlocks: dom.querySelectorAll(".md-code-block").length,
    languageLabels,
    svgs: dom.getElementsByTagName("svg").length,
  };
}

const perThousandBlocks = (work: Work, key: keyof Work) => (work[key] / work.blocks) * 1000;

describe("work per document size", () => {
  it("creates block buttons and listeners only near the viewport, and no observer per block", async () => {
    const small = await open(doc100k);
    const large = await open(doc1m);
    console.info(JSON.stringify({ small, large }));
    expect(large.blocks).toBeGreaterThan(small.blocks * 8);
    // Buttons, their icons and their listeners are made for blocks near the viewport only.
    expect(large.buttons).toBeLessThan(60);
    expect(large.svgs).toBeLessThan(60);
    expect(large.buttons).toBeLessThanOrEqual(small.buttons * 2);
    expect(perThousandBlocks(large, "listeners")).toBeLessThan(300);
    // Observers watch the document as a whole, not each block.
    expect(large.observed).toBeLessThan(20);
    // Every code block's language is a named button for screen readers, near or not.
    expect(large.codeBlocks).toBeGreaterThan(100);
    expect(large.languageLabels).toBe(large.codeBlocks);
    // DOM per block stays what it is for a short document.
    expect(perThousandBlocks(large, "nodes")).toBeLessThan(perThousandBlocks(small, "nodes") * 1.2);
    expect(large.nodes / small.nodes).toBeLessThan(12);
  });

  it("makes a block's buttons once it scrolls near the viewport", async () => {
    await open(doc1m);
    const mount = h?.mount;
    if (!mount) throw new Error("not open");
    const last = h?.dom().querySelectorAll(".md-code-block");
    const block = last?.[last.length - 1];
    if (!block) throw new Error("no code block");
    expect(block.querySelector('[aria-label="Copy code"]')).toBeNull();
    // Scrolling to the end first lays out what WebKit has not laid out yet.
    await expect
      .poll(() => {
        mount.scrollTop = mount.scrollHeight;
        block.scrollIntoView();
        return block.querySelector('[aria-label="Copy code"]');
      })
      .not.toBeNull();
  });
});
