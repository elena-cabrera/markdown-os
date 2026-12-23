import type { EditorOptions, MarkdownEditor } from "@markdown-os/editor";
import { FakeEditor } from "./fake-editor.ts";

/** Drop-in for `@markdown-os/editor` in browser tests: a textarea, so shell tests do not depend on the editor. */
export function createEditor(options: EditorOptions): MarkdownEditor {
  return new FakeEditor(options.mount, options.theme);
}
