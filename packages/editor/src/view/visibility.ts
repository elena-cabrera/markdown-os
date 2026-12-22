/**
 * One IntersectionObserver per editor for everything that renders lazily (code highlighting,
 * diagrams, math, HTML). A callback runs once, the first time its element comes within
 * `margin` of the viewport; observe again to be told again.
 */
export class Visibility {
  private readonly observer: IntersectionObserver;
  private readonly pending = new Map<Element, () => void>();

  constructor(root: HTMLElement, margin = "800px 0px") {
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const callback = this.pending.get(entry.target);
          this.forget(entry.target);
          callback?.();
        }
      },
      { root, rootMargin: margin },
    );
  }

  whenNear(element: Element, callback: () => void) {
    this.pending.set(element, callback);
    this.observer.observe(element);
  }

  forget(element: Element) {
    if (this.pending.delete(element)) this.observer.unobserve(element);
  }

  destroy() {
    this.observer.disconnect();
    this.pending.clear();
  }
}
