import type { Node } from "prosemirror-model";
import {
  AllSelection,
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { h } from "../ui/dom.ts";
import { skipsOffscreenBlocks } from "../ui/engine.ts";
import { isMac } from "../ui/shortcuts.ts";

/** Documents with fewer top-level blocks are laid out at once. */
const minBlocks = 150;
/** What is laid out before the first frame: a few screens of text. */
const firstSize = 8000;
/** Layout time per frame while the rest is laid out in the background. */
const budgetMs = 8;
/** At most this many frames to lay out the whole document in the background. */
const maxFrames = 100;
/** Laid-out content kept below the bottom of the viewport. */
const ahead = 1500;
const hiddenClass = "md-deferred";
/** Background layout waits until scrolling, typing and clicking have paused this long. */
const quietMs = 300;
/** No `wheel`: in WebKit a wheel listener alone makes every frame of a long document slower. */
const inputs = ["scroll", "keydown", "pointerdown"] as const;

interface Deferred {
  /** Start of the first top-level block that is not laid out yet; the document size when all are. */
  boundary: number;
  /** One pass over a document, from when it is shown until it is all laid out. */
  run: object;
}

const key = new PluginKey<Deferred>("deferred-layout");

type Restart = { restart: number };

/** The start of the first block that starts after `pos`. */
function blockAfter(doc: Node, pos: number): number {
  if (pos >= doc.content.size) return doc.content.size;
  const $pos = doc.resolve(pos);
  return $pos.depth ? $pos.after(1) : pos + ($pos.nodeAfter?.nodeSize ?? 0);
}

/** Whether `doc` is laid out a part at a time (in WebKit only: see `deferredLayoutPlugin`). */
export function laysOutInParts(doc: Node): boolean {
  return !skipsOffscreenBlocks && doc.childCount >= minBlocks;
}

function startAt(doc: Node, from: number): Deferred {
  const boundary = laysOutInParts(doc)
    ? blockAfter(doc, Math.min(from + firstSize, doc.content.size))
    : doc.content.size;
  return { boundary, run: {} };
}

/** Whether a change reaches into the part that is not laid out. */
function touchesHidden(boundary: number, tr: Transaction): boolean {
  let at = boundary;
  for (const map of tr.mapping.maps) {
    let touches = false;
    map.forEach((_from, to) => {
      if (to >= at) touches = true;
    });
    if (touches) return true;
    at = map.map(at, 1);
  }
  return false;
}

function apply(tr: Transaction, value: Deferred, state: EditorState): Deferred {
  const { doc, selection } = state;
  const meta = tr.getMeta(key) as number | Restart | undefined;
  if (typeof meta === "object") return startAt(doc, meta.restart);
  let next = value.boundary;
  if (tr.docChanged) {
    next =
      next >= tr.before.content.size || touchesHidden(next, tr)
        ? doc.content.size
        : tr.mapping.map(next, 1);
  }
  if (typeof meta === "number" && meta >= next) next = blockAfter(doc, meta);
  if (!(selection instanceof AllSelection) && selection.head >= next)
    next = blockAfter(doc, selection.head);
  next = Math.min(next, doc.content.size);
  return next === value.boundary ? value : { boundary: next, run: value.run };
}

/**
 * Whether a key goes to the end of the document. On macOS plain End scrolls there; elsewhere it
 * ends the line, and Ctrl+End goes there.
 */
export function goesToEnd(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey">, mac: boolean) {
  if (mac) return event.key === "End" || (event.key === "ArrowDown" && event.metaKey);
  return event.key === "End" && event.ctrlKey;
}

/** Lays out the document through the block at `pos` now, before something measures it. */
export function layOutThrough(view: EditorView, pos: number) {
  const deferred = key.getState(view.state);
  if (deferred && pos >= deferred.boundary) view.dispatch(view.state.tr.setMeta(key, pos));
}

/** `state`, laid out again only from the start up to a few screens past `from`. */
export function deferLayoutFrom(state: EditorState, from: number): EditorState {
  if (key.getState(state) === undefined) return state;
  return state.apply(state.tr.setMeta(key, { restart: from } satisfies Restart));
}

/**
 * Lays out a long document a part at a time. WebKit styles and lays out every block of a
 * document when it is shown (about 600 ms for 1 MB), and `content-visibility` does not spare it
 * that work. So the top-level blocks after the first screens get `display: none`, and are shown
 * from top to bottom, a slice per frame within a time budget, until all are laid out. Whatever
 * needs a position further down (scrolling there, the selection, a jump, find) lays out the
 * document up to it first. A spacer stands for the height still hidden.
 *
 * Copying, select all and printing read the document, not the page, so they are whole at any
 * time. The class is set on the blocks directly, with ProseMirror's observer paused, because a
 * decoration per block makes every transaction compare thousands of them.
 */
export function deferredLayoutPlugin(scroller: HTMLElement) {
  return new Plugin<Deferred>({
    key,
    state: {
      init: (_, state) => startAt(state.doc, 0),
      apply: (tr, value, _old, state) => apply(tr, value, state),
    },
    props: {
      handleKeyDown(view, event) {
        if (goesToEnd(event, isMac)) layOutThrough(view, view.state.doc.content.size);
        return false;
      },
    },
    view: (view) => new DeferredLayout(view, scroller),
  });
}

/** ProseMirror's DOM observer, which would read a class change on a block as an edit. */
interface Observed {
  domObserver?: { stopped?: (change: () => void) => void };
}

class DeferredLayout {
  private readonly spacer = h("div", { class: "md-deferred-space", "aria-hidden": "true" });
  /** The first block with `hiddenClass`; every block after it has it too. */
  private firstHidden: Element | null = null;
  private run: object | null = null;
  private frame = 0;
  private filling = 0;
  /** Blocks per frame, adjusted to the time budget. */
  private slice = 50;
  private lastInput = 0;
  private listening = false;

  constructor(
    private readonly view: EditorView,
    private readonly scroller: HTMLElement,
  ) {
    view.dom.after(this.spacer);
    this.update();
  }

  update() {
    const deferred = key.getState(this.view.state);
    // Once all is laid out, an edit costs nothing here.
    if (!deferred || (deferred.run === this.run && this.done && !this.firstHidden)) return;
    // A keystroke changes nothing here: it pays for no layout until the boundary moves.
    if (this.sync(deferred)) this.fill();
    this.listen(!this.done);
    this.schedule();
  }

  /** Listeners only while something is hidden: WebKit pays for them on every frame. */
  private listen(on: boolean) {
    if (on === this.listening) return;
    this.listening = on;
    const method = on ? "addEventListener" : "removeEventListener";
    this.scroller[method]("scroll", this.onScroll, { passive: true });
    for (const type of inputs) this.scroller[method](type, this.onInput, { passive: true });
  }

  private get boundary(): number {
    return key.getState(this.view.state)?.boundary ?? this.view.state.doc.content.size;
  }

  private get done(): boolean {
    return this.boundary >= this.docSize;
  }

  /**
   * Puts the class on the blocks from the boundary on, and takes it off the blocks before.
   * Whether anything changed.
   */
  private sync({ run }: Deferred): boolean {
    const target = this.done ? null : this.view.nodeDOM(this.boundary);
    const first =
      target instanceof Element && target.parentElement === this.view.dom ? target : null;
    const restarted = run !== this.run;
    this.run = run;
    if (first === this.firstHidden && !restarted) return false;
    const dom = this.view.dom;
    this.withoutObserver(() => {
      // A new pass (another document, or this one shown again) may find blocks hidden anywhere.
      if (restarted) for (const block of dom.children) block.classList.remove(hiddenClass);
      else if (!first) {
        for (let block = this.firstHidden; block; block = block.nextElementSibling)
          block.classList.remove(hiddenClass);
      }
      if (!first) return;
      for (
        let block = first.previousElementSibling;
        block?.classList.contains(hiddenClass);
        block = block.previousElementSibling
      )
        block.classList.remove(hiddenClass);
      for (
        let block: Element | null = first;
        block && !block.classList.contains(hiddenClass);
        block = block.nextElementSibling
      )
        block.classList.add(hiddenClass);
    });
    this.firstHidden = first;
    return true;
  }

  private withoutObserver(change: () => void) {
    const observer = (this.view as unknown as Observed).domObserver;
    // Without a way to pause it, nothing is hidden: the document is laid out as usual.
    if (typeof observer?.stopped === "function") observer.stopped(change);
  }

  private schedule() {
    if (this.frame || this.done) return;
    this.frame = requestAnimationFrame(this.step);
  }

  /** The last position of the `count` blocks after the boundary. */
  private after(count: number): number {
    const { doc } = this.view.state;
    let pos = 0;
    let index = 0;
    for (; index < doc.childCount && pos < this.boundary; index++) pos += doc.child(index).nodeSize;
    for (const end = index + count; index < end && index < doc.childCount; index++)
      pos += doc.child(index).nodeSize;
    return pos - 1;
  }

  private readonly step = () => {
    this.frame = 0;
    if (this.done || this.view.isDestroyed) return;
    // Scrolling and typing get the frames to themselves; what they need is laid out by `fill`.
    if (!this.view.composing && performance.now() - this.lastInput > quietMs) {
      const start = performance.now();
      layOutThrough(this.view, this.after(this.slice));
      void this.view.dom.offsetHeight;
      const spent = Math.max(performance.now() - start, 0.5);
      // Every pass also costs time in proportion to the number of blocks, whatever the slice:
      // with many small blocks the slice grows so that the document is done in `maxFrames`.
      const least = Math.ceil(this.view.state.doc.childCount / maxFrames);
      this.slice = Math.round(Math.max((this.slice * budgetMs) / spent, least, 10));
      this.fill();
    }
    this.schedule();
  };

  /**
   * Fills in the frame's animation callbacks rather than in the scroll event: laying out from a
   * scroll event stops WebKit's scroll anchoring for good, so content that grows above the
   * viewport later (an image that arrives) pushes what is shown down.
   */
  private readonly onScroll = () => {
    this.filling ||= requestAnimationFrame(() => {
      this.filling = 0;
      this.fill();
    });
  };

  private readonly onInput = () => {
    this.lastInput = performance.now();
  };

  /** Lays out at once what the viewport (and `ahead` px below it) shows, and sizes the spacer. */
  private readonly fill = () => {
    if (!this.firstHidden) {
      this.spacer.style.height = "";
      return;
    }
    // Nothing is laid out while the editor is not shown.
    if (!this.view.dom.offsetParent) return;
    const bottom = this.scroller.getBoundingClientRect().bottom + ahead;
    for (let missing = bottom - this.contentBottom(); !this.done && missing > 0; ) {
      // As much as the missing height holds at the height per position so far, in one pass.
      const estimate = this.boundary + Math.ceil(missing / this.heightPerPosition());
      layOutThrough(this.view, Math.max(this.after(20), Math.min(estimate, this.docSize)));
      missing = bottom - this.contentBottom();
    }
    this.spacer.style.height = this.done
      ? ""
      : `${Math.round((this.docSize - this.boundary) * this.heightPerPosition())}px`;
  };

  private get docSize(): number {
    return this.view.state.doc.content.size;
  }

  private contentBottom(): number {
    const last = this.firstHidden?.previousElementSibling ?? this.view.dom.lastElementChild;
    return last ? last.getBoundingClientRect().bottom : 0;
  }

  /** Height per document position of what is laid out, to estimate the rest. */
  private heightPerPosition(): number {
    const shown = this.contentBottom() - this.view.dom.getBoundingClientRect().top;
    return Math.max(shown, 1) / Math.max(this.boundary, 1);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.filling);
    this.listen(false);
    this.spacer.remove();
  }
}
