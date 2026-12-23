import { useLayoutEffect, useState } from "preact/hooks";

/** Rows rendered beyond each edge of the visible part, so a fast scroll shows no gap. */
const overscan = 20;
/** Distance between the tops of two rows until one has been measured. */
const defaultPitch = 28;

export interface RowWindow {
  /** Distance between the tops of two rows. */
  pitch: number;
  /** Indices to render, ascending: the rows in view and the `pinned` ones. */
  indices: number[];
}

/**
 * The rows of a long list worth rendering: those in view in `scroller` plus `pinned` ones (the
 * focused row and its neighbours, so Tab keeps walking the list). The space of the rows between
 * them is left as a margin. All rows must have the same height: a taller one would move the
 * content when it leaves the window, and with it the scroll position and the window, without end.
 */
export function useRowWindow(
  scroller: HTMLElement | null,
  count: number,
  pinned: readonly number[],
): RowWindow {
  const [view, setView] = useState({ top: 0, height: 0 });
  const [pitch, setPitch] = useState(defaultPitch);

  useLayoutEffect(() => {
    if (!scroller) return;
    const read = () => setView({ top: scroller.scrollTop, height: scroller.clientHeight });
    read();
    const resize = new ResizeObserver(read);
    resize.observe(scroller);
    scroller.addEventListener("scroll", read, { passive: true });
    return () => {
      resize.disconnect();
      scroller.removeEventListener("scroll", read);
    };
  }, [scroller]);

  useLayoutEffect(() => {
    const row = scroller?.querySelector("[data-row]");
    const height = row?.getBoundingClientRect().height;
    if (row && height) setPitch(height + Number.parseFloat(getComputedStyle(row).marginBottom));
  });

  const first = Math.max(0, Math.floor(view.top / pitch) - overscan);
  const last = Math.min(count, Math.ceil((view.top + view.height) / pitch) + overscan);
  const indices = new Set<number>();
  for (let i = first; i < last; i++) indices.add(i);
  for (const i of pinned) if (i >= 0 && i < count) indices.add(i);
  return { pitch, indices: [...indices].sort((a, b) => a - b) };
}
