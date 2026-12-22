import type { EditorOptions, MarkdownEditor, ThemeId } from "@markdown-os/editor";
import { render } from "preact";
import { Dialogs } from "./dialogs/dialog-store.ts";
import type { Platform } from "./platform/types.ts";
import { EditorSignals } from "./state/editor-signals.ts";
import { LayoutStore } from "./state/layout.ts";
import { StatusStore } from "./state/status.ts";
import { ThemeStore, themeInfo } from "./state/theme.ts";
import { Workspace } from "./state/workspace.ts";
import { openLink } from "./ui/actions.ts";
import { type App, AppContext } from "./ui/app-context.ts";
import { browserLocation } from "./ui/browser-location.ts";
import { installDropImport } from "./ui/drop.ts";
import { followFullscreen } from "./ui/focus-mode.ts";
import { installShortcuts } from "./ui/keyboard.ts";
import { prefetchLazyParts } from "./ui/lazy-parts.ts";
import { installLifecycle } from "./ui/lifecycle.ts";
import { dialogPrompts } from "./ui/prompts.ts";
import { Shell } from "./ui/Shell.tsx";
import { installTooltips } from "./ui/tooltip.ts";
import { reportUndoState } from "./ui/undo-state.ts";

export interface StartOptions {
  platform: Platform;
  createEditor: (options: EditorOptions) => MarkdownEditor;
  /** Element the app renders into. */
  root: HTMLElement;
  /** Aborting it removes the app's window and document listeners and platform subscription. */
  signal?: AbortSignal;
}

/** Builds the app, renders it and loads the workspace. Resolves once the first document is shown. */
export async function startApp({
  platform,
  createEditor,
  root,
  signal = new AbortController().signal,
}: StartOptions): Promise<App> {
  const status = new StatusStore();
  const dialogs = new Dialogs();
  const theme = new ThemeStore();
  const layout = new LayoutStore();
  const editorMount = document.createElement("div");
  editorMount.className = "editor-scroll";

  let app: App | null = null;
  const editor = createEditor({
    mount: editorMount,
    theme: theme.current.value,
    host: {
      imageUrl: (src) => app?.workspace.imageUrl(src) ?? src,
      saveImage: (file) => {
        if (!app) throw new Error("The app is not ready.");
        return app.workspace.saveImage(file);
      },
      openLink: (href) => app && openLink(app, href),
      form: (dialog) => dialogs.form(dialog),
    },
  });
  theme.onChange((id) => editor.setTheme(id));
  const titleBar = (id: ThemeId) =>
    platform.windowTheme?.(theme.picked ? themeInfo(id).dark : null);
  if (theme.picked) titleBar(theme.current.value);
  theme.onChange(titleBar);

  const workspace = new Workspace({
    platform,
    editor,
    prompts: dialogPrompts(dialogs),
    status,
    location: browserLocation,
  });
  app = {
    platform,
    workspace,
    editor,
    editorMount,
    editorSignals: new EditorSignals(editor),
    dialogs,
    theme,
    status,
    layout,
  };

  render(
    <AppContext.Provider value={app}>
      <Shell />
    </AppContext.Provider>,
    root,
  );

  const unsubscribe = platform.subscribe((event) => void workspace.handleEvent(event));
  signal.addEventListener("abort", unsubscribe);
  installShortcuts(app, signal);
  installDropImport(app, signal);
  installLifecycle(app, signal);
  reportUndoState(app, signal);
  installTooltips(() => workspace.os.value, signal);
  followFullscreen(layout, signal);

  await workspace.start();
  prefetchLazyParts(app);
  return app;
}
