import type { EditorView } from "prosemirror-view";
import type { EditorHost, FormDialog, ThemeId } from "./types.ts";
import type { Visibility } from "./view/visibility.ts";

/** What node views and plugins share with the editor that created them. */
export interface EditorContext {
  readonly host: EditorHost;
  readonly visibility: Visibility;
  readonly theme: ThemeId;
  /** Called after the theme changed. Returns an unsubscribe function. */
  onTheme(listener: (theme: ThemeId) => void): () => void;
  /** `host.form`, keeping the editor's scroll position and focus across the dialog. */
  ask(view: EditorView, dialog: FormDialog): Promise<Record<string, string> | null>;
}

export function createContext(
  host: EditorHost,
  mount: HTMLElement,
  visibility: Visibility,
  theme: ThemeId,
) {
  const listeners = new Set<(theme: ThemeId) => void>();
  const context = {
    host,
    visibility,
    theme,
    onTheme(listener: (theme: ThemeId) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async ask(view: EditorView, dialog: FormDialog) {
      const scrollTop = mount.scrollTop;
      const result = await host.form(dialog);
      mount.scrollTop = scrollTop;
      view.focus();
      mount.scrollTop = scrollTop;
      return result;
    },
    setTheme(next: ThemeId) {
      if (next === context.theme) return;
      context.theme = next;
      for (const listener of listeners) listener(next);
    },
  };
  return context satisfies EditorContext;
}
