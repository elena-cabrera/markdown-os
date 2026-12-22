import type { MarkdownEditor } from "@markdown-os/editor";
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { Dialogs } from "../dialogs/dialog-store.ts";
import type { Platform } from "../platform/types.ts";
import type { EditorSignals } from "../state/editor-signals.ts";
import type { LayoutStore } from "../state/layout.ts";
import type { StatusStore } from "../state/status.ts";
import type { ThemeStore } from "../state/theme.ts";
import type { Workspace } from "../state/workspace.ts";

/** Everything the components share. Built once in app.tsx. */
export interface App {
  platform: Platform;
  workspace: Workspace;
  editor: MarkdownEditor;
  /** The editor's scroll container, placed in the view area by EditorView. */
  editorMount: HTMLElement;
  editorSignals: EditorSignals;
  dialogs: Dialogs;
  theme: ThemeStore;
  status: StatusStore;
  layout: LayoutStore;
}

export const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error("useApp outside AppContext");
  return app;
}
