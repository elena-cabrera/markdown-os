import type { ActiveState, FindState, HeadingInfo, MarkdownEditor } from "@markdown-os/editor";
import { signal } from "@preact/signals";

const NOTHING_ACTIVE: ActiveState = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  link: false,
  bulletList: false,
  orderedList: false,
  taskList: false,
  blockquote: false,
  heading: 0,
  canUndo: false,
  canRedo: false,
};

/** Editor events as signals for the toolbar, outline and find bar. */
export class EditorSignals {
  readonly active = signal<ActiveState>(NOTHING_ACTIVE);
  readonly headings = signal<HeadingInfo[]>([]);
  /** Index in `headings` of the section at the top of the viewport, or -1. */
  readonly currentHeading = signal(-1);
  readonly find = signal<FindState>({ query: "", total: 0, current: 0 });

  constructor(editor: MarkdownEditor) {
    editor.on("active", (state) => {
      this.active.value = state;
    });
    editor.on("headings", (headings) => {
      this.headings.value = headings;
      this.currentHeading.value = editor.headingAtScroll();
    });
    editor.on("find", (state) => {
      this.find.value = state;
    });
  }
}
