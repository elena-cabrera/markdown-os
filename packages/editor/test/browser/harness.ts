import "../../../app/src/styles/themes.css";
import "../../src/editor.css";
import type { Node } from "prosemirror-model";
import { page, userEvent } from "vitest/browser";
import { createEditor } from "../../src/index.ts";
import type { DocSession, EditorHost, FormDialog, MarkdownEditor } from "../../src/types.ts";
import { isMac } from "../../src/ui/shortcuts.ts";

await page.viewport(1024, 800);

/** The platform's command key, as userEvent names it. */
export const mod = isMac ? "Meta" : "Control";

export interface Harness {
  editor: MarkdownEditor;
  mount: HTMLElement;
  /** Dialogs the editor asked for, in order. */
  dialogs: FormDialog[];
  /** Answers for the next dialogs; an empty queue cancels. */
  answers: (Record<string, string> | null)[];
  opened: string[];
  saved: File[];
  session: DocSession;
  doc(): Node;
  /** The document in ProseMirror's compact notation: `doc(paragraph("a"))`. */
  shape(): string;
  /** The editable element. */
  dom(): HTMLElement;
  destroy(): void;
}

let current: Harness | null = null;

export function setup(text = "", height = 600): Harness {
  current?.destroy();
  const mount = document.createElement("div");
  mount.style.cssText = `position:fixed;inset:0 auto auto 0;box-sizing:border-box;width:900px;padding:0 48px;height:${height}px;overflow:auto;background:var(--editor-bg)`;
  document.body.append(mount);
  const dialogs: FormDialog[] = [];
  const answers: (Record<string, string> | null)[] = [];
  const opened: string[] = [];
  const saved: File[] = [];
  const host: EditorHost = {
    imageUrl: (src) => src,
    saveImage: async (file) => {
      saved.push(file);
      return `images/${file.name}`;
    },
    openLink: (href) => {
      opened.push(href);
    },
    form: async (dialog) => {
      dialogs.push(dialog);
      return answers.shift() ?? null;
    },
  };
  const editor = createEditor({ mount, host, theme: "light" });
  const session = editor.createSession(text);
  editor.show(session);
  const harness: Harness = {
    editor,
    mount,
    dialogs,
    answers,
    opened,
    saved,
    session,
    doc: () => {
      const active = editor.session;
      if (!active) throw new Error("no session shown");
      return active.state.doc;
    },
    shape: () => harness.doc().toString(),
    dom: () => mount.querySelector<HTMLElement>(".ProseMirror") as HTMLElement,
    destroy() {
      editor.destroy();
      mount.remove();
      if (current === harness) current = null;
    },
  };
  current = harness;
  return harness;
}

/** Click just after the first occurrence of `text` on screen, which puts the caret there. */
export async function clickAfter(h: Harness, text: string) {
  await clickAtChar(h, text, text.length - 1, "right");
}

/** Click just before the first occurrence of `text`. */
export async function clickBefore(h: Harness, text: string) {
  await clickAtChar(h, text, 0, "left");
}

async function clickAtChar(h: Harness, text: string, index: number, side: "left" | "right") {
  const rect = await settledRect(() => charRange(h, text, index));
  // Click through the editor element: locators derived from cells are unreliable.
  const box = h.dom().getBoundingClientRect();
  const x = side === "right" ? rect.right - 1 : rect.left + 1;
  await userEvent.click(h.dom(), {
    position: { x: x - box.left, y: (rect.top + rect.bottom) / 2 - box.top },
  });
}

/** Highlighting splits the text of code into several nodes, so `text` is looked for across them. */
function charRange(h: Harness, text: string, index: number): Range {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(h.dom(), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  const found = nodes
    .map((node) => node.data)
    .join("")
    .indexOf(text);
  if (found < 0) throw new Error(`"${text}" is not on screen`);
  let at = found + index;
  const node = nodes.find((candidate) => {
    if (at < candidate.data.length) return true;
    at -= candidate.data.length;
    return false;
  });
  if (!node) throw new Error(`"${text}" is not on screen`);
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, at + 1);
  return range;
}

/**
 * The box of a range once it stops moving: lazily rendered blocks above it (formulas,
 * diagrams, off-screen placeholders) change height during the first frames. The range is asked
 * for on every frame, because highlighting replaces the text nodes it would hold on to.
 */
async function settledRect(range: () => Range): Promise<DOMRect> {
  // Blocks near the viewport finish rendering on the first frames.
  await nextFrame();
  await nextFrame();
  let rect = range().getBoundingClientRect();
  for (let frame = 0; frame < 60; frame++) {
    await nextFrame();
    const next = range().getBoundingClientRect();
    if (next.top === rect.top && next.left === rect.left) return next;
    rect = next;
  }
  return rect;
}

export async function type(text: string) {
  await userEvent.keyboard(text);
}

/** Wait until every formula is rendered, so the layout no longer moves under the pointer. */
export async function mathRendered(h: Harness) {
  await waitFor(() =>
    [...h.mount.querySelectorAll(".md-math-output")].every((el) => el.querySelector(".katex")),
  );
}

export function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

export async function waitFor(check: () => boolean, timeout = 3000) {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > timeout) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
