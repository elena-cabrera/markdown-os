import { blockRange } from "./block-range.ts";

/**
 * Tells lazily rendered parts (code highlighting, diagrams, math, HTML, block buttons) when
 * they come within `margin` px of the viewport. A callback runs once; register again to be told
 * again.
 *
 * One range check per frame after a scroll, a change of the document's height or a change of
 * the top-level blocks, instead of an IntersectionObserver entry per element: WebKit recomputes
 * every observed element on every rendering update, which made typing and scrolling in a long
 * document cost time in proportion to its length. The check finds the top-level blocks in range
 * by binary search and looks only at what waits inside them.
 */
export class Visibility {
  private container: HTMLElement | null = null;
  private blocks: Element[] | null = null;
  private deferred: HTMLCollectionOf<Element> | null = null;
  /** Waiting elements whose top-level block is not known yet (not attached when registered). */
  private readonly unplaced = new Map<Element, () => void>();
  private readonly byBlock = new Map<Element, Map<Element, () => void>>();
  private readonly blockOf = new Map<Element, Element>();
  private readonly mutations = new MutationObserver(() => {
    this.blocks = null;
    this.schedule();
  });
  private readonly resizes = new ResizeObserver(() => this.schedule());
  private pending = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly margin = 800,
  ) {
    root.addEventListener("scroll", this.schedule, { passive: true });
    this.resizes.observe(root);
  }

  /** The element whose children are the top-level blocks. */
  attach(container: HTMLElement) {
    this.container = container;
    this.deferred = container.getElementsByClassName("md-deferred");
    this.blocks = null;
    this.mutations.observe(container, { childList: true });
    // A block that grows or shrinks in place moves the blocks after it.
    this.resizes.observe(container);
    this.schedule();
  }

  whenNear(element: Element, callback: () => void) {
    this.forget(element);
    this.unplaced.set(element, callback);
    this.schedule();
  }

  forget(element: Element) {
    if (this.unplaced.delete(element)) return;
    const block = this.blockOf.get(element);
    if (!block) return;
    this.blockOf.delete(element);
    const waiting = this.byBlock.get(block);
    waiting?.delete(element);
    if (waiting?.size === 0) this.byBlock.delete(block);
  }

  /** Elements still waiting. */
  private get size(): number {
    return this.unplaced.size + this.blockOf.size;
  }

  /**
   * Checks once the next frame is laid out and drawn, as an IntersectionObserver reports. Before
   * that, Chromium gives the blocks that `content-visibility: auto` skips their placeholder
   * height, which puts far blocks within range.
   */
  private readonly schedule = () => {
    if (this.pending || this.size === 0) return;
    this.pending = true;
    requestAnimationFrame(() => setTimeout(this.check));
  };

  private readonly check = () => {
    this.pending = false;
    const container = this.container;
    if (!container) return;
    if (!this.blocks) this.replace(container);
    this.place(container);
    const box = this.root.getBoundingClientRect();
    if (box.height === 0) return;
    const top = box.top - this.margin;
    const bottom = box.bottom + this.margin;
    this.blocks ??= Array.from(container.children);
    // Blocks from the first one whose layout is deferred on have no box yet.
    const deferred = this.deferred?.[0];
    const index = deferred ? this.blocks.indexOf(deferred) : -1;
    const count = index < 0 ? this.blocks.length : index;
    const due: (() => void)[] = [];
    for (const block of blockRange(this.blocks, top, bottom, count)) {
      const waiting = this.byBlock.get(block);
      if (!waiting) continue;
      for (const [element, callback] of waiting) {
        const rect = element.getBoundingClientRect();
        if (rect.bottom < top || rect.top > bottom) continue;
        this.forget(element);
        due.push(callback);
      }
    }
    for (const callback of due) callback();
    // What just rendered may have changed heights: look again once it is laid out.
    if (due.length) this.schedule();
  };

  /** After the top-level blocks changed, files again what waits in blocks that left. */
  private replace(container: HTMLElement) {
    for (const [block, waiting] of this.byBlock) {
      if (block.parentElement === container) continue;
      this.byBlock.delete(block);
      for (const [element, callback] of waiting) {
        this.blockOf.delete(element);
        this.unplaced.set(element, callback);
      }
    }
  }

  /** Files newly registered elements under their top-level block, once they are attached. */
  private place(container: HTMLElement) {
    for (const [element, callback] of this.unplaced) {
      let block: Element | null = element;
      while (block && block.parentElement !== container) block = block.parentElement;
      if (!block) continue;
      this.unplaced.delete(element);
      this.blockOf.set(element, block);
      const waiting = this.byBlock.get(block) ?? new Map<Element, () => void>();
      this.byBlock.set(block, waiting);
      waiting.set(element, callback);
    }
  }

  destroy() {
    this.container = null;
    this.root.removeEventListener("scroll", this.schedule);
    this.mutations.disconnect();
    this.resizes.disconnect();
    this.unplaced.clear();
    this.byBlock.clear();
    this.blockOf.clear();
  }
}
