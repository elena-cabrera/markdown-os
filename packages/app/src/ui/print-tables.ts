/** Font sizes, in px, tried in turn for a table wider than the printed page. */
const SMALLER_FONTS = [13, 12, 11, 10];

/**
 * Fit every table of the print copy in `root` (already in the page) to the page width: a table
 * that does not fit gets the largest smaller font that fits, and only when the smallest one is
 * still too wide may its words break.
 */
export function fitTablesToPage(root: HTMLElement): void {
  root.classList.add("measuring");
  try {
    for (const table of root.querySelectorAll<HTMLTableElement>("table")) {
      const fits = () => table.offsetWidth <= (table.parentElement?.clientWidth ?? 0);
      for (const size of SMALLER_FONTS) {
        if (fits()) break;
        table.style.fontSize = `${size}px`;
      }
      if (!fits()) table.classList.add("break-words");
    }
  } finally {
    root.classList.remove("measuring");
  }
}
