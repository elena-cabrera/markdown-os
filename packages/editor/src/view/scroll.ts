import type { EditorView } from "prosemirror-view";
import { layOutThrough } from "./deferred-layout.ts";

/** Viewport-relative top of the content at `pos`. */
export function topOf(view: EditorView, pos: number): number | null {
  const node = view.nodeDOM(pos);
  if (node instanceof HTMLElement) return node.getBoundingClientRect().top;
  try {
    return view.coordsAtPos(pos).top;
  } catch {
    return null;
  }
}

/** The latest scroll per container: an older one stops correcting when a new one starts. */
const latest = new WeakMap<HTMLElement, object>();

/**
 * Scroll `container` so that `pos` sits `offset` px below its top (or in the middle when
 * `center`). Blocks with `content-visibility: auto` get their real height only once they come
 * near the viewport, so the target can move after the first scroll: it is checked again for a
 * few frames and corrected.
 */
export function scrollToPos(
  view: EditorView,
  container: HTMLElement,
  pos: number,
  { offset = 14, center = false, smooth = false } = {},
) {
  layOutThrough(view, pos);
  const delta = () => {
    const top = topOf(view, pos);
    if (top === null) return 0;
    const box = container.getBoundingClientRect();
    const target = center ? box.top + container.clientHeight / 2 - 20 : box.top + offset;
    return top - target;
  };
  container.scrollBy({ top: delta(), behavior: smooth ? "smooth" : "instant" });
  const token = {};
  latest.set(container, token);
  const doc = view.state.doc;
  let frames = 0;
  let last = -1;
  const settle = () => {
    // Positions are only meaningful for the document they were taken from.
    if (view.isDestroyed || view.state.doc !== doc || latest.get(container) !== token) return;
    // Wait for a smooth scroll to stop before correcting.
    if (container.scrollTop !== last) {
      last = container.scrollTop;
      if (++frames < 120) requestAnimationFrame(settle);
      return;
    }
    const rest = delta();
    if (Math.abs(rest) > 2) container.scrollBy({ top: rest, behavior: "instant" });
  };
  requestAnimationFrame(settle);
}
