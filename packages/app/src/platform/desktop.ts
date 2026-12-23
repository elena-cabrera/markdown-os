/**
 * Platform for the Tauri desktop app (apps/desktop). The shell inlines the boot payload as
 * `window.__MDOS_BOOT__` on the window's first load, so the first frame needs no IPC; a reloaded
 * page asks for it instead.
 */
import { Channel } from "@tauri-apps/api/core";
import { installContextMenu } from "./desktop/context-menu.ts";
import { shellEvents } from "./desktop/events.ts";
import { imageUrl } from "./desktop/images.ts";
import { call, frame, unframeDoc } from "./desktop/ipc.ts";
import { blockReloadKeys } from "./desktop/reload-keys.ts";
import { undoTracker } from "./desktop/undo-state.ts";
import { checkForUpdate } from "./desktop/updates.ts";
import type { Boot, Platform } from "./types.ts";

const EXTERNAL_LINK = /^(https?:|mailto:)/i;
const DROPPED_MESSAGE = "markdown-os:open-dropped";

interface WebView2 {
  postMessageWithAdditionalObjects(message: string, objects: unknown[]): void;
}

export default async function createPlatform(): Promise<Platform> {
  const boot = window.__MDOS_BOOT__ ?? (await call<Boot>("boot"));
  // Only the macOS menu bar shows Undo; the context menu asks when it opens.
  const undo = undoTracker(boot.os === "macos" ? undefined : () => {});
  installContextMenu(undo.editor);
  blockReloadKeys();
  const events = shellEvents(boot.os);
  return {
    kind: "desktop",
    boot: async () => boot,
    subscribe: events.subscribe,
    listFiles: () => call<string[]>("list_files"),
    readDoc: async (path) => unframeDoc(path, await call<ArrayBuffer>("read_doc", { path })),
    writeDoc: (path, text, baseRevision) =>
      call<string>("write_doc", frame([path, baseRevision ?? ""], text)),
    createDoc: async (path, text) => {
      const created = await call<{ path: string; revision: string }>(
        "create_doc",
        frame([path], text),
      );
      return { ...created, text };
    },
    rename: (from, to) => call<void>("rename", { from, to }),
    deleteDoc: (path) => call<void>("delete_doc", { path }),
    saveImage: async (docPath, name, data) => {
      const bytes = new Uint8Array(await data.arrayBuffer());
      return call<string>("save_image", frame([docPath, name], bytes));
    },
    imageUrl: (docPath, src) => imageUrl(boot.os, docPath, src),
    openExternal: (url) => {
      if (EXTERNAL_LINK.test(url)) void call("plugin:opener|open_url", { url }).catch(() => {});
    },
    exportPdf: (suggestedName) => call<boolean>("export_pdf", { suggestedName }),
    pickPath: () => call<string | null>("pick_path"),
    openPath: (path) => call<Boot>("open_path", { path }),
    closeWorkspace: () => call<Boot>("close_workspace"),
    openDropped: (file) => {
      const webview = (window as { chrome?: { webview?: WebView2 } }).chrome?.webview;
      if (webview) webview.postMessageWithAdditionalObjects(DROPPED_MESSAGE, [file]);
      else void call("open_dropped", { name: file.name }).catch(() => {});
    },
    checkForUpdate: () => checkForUpdate(boot.appVersion),
    canInstallUpdate: () => call<boolean>("can_update"),
    downloadUpdate: (progress) =>
      call<void>("download_update", { progress: new Channel<number | null>(progress) }),
    installUpdate: (reopen) => call<void>("install_update", { reopen }),
    ready: () => void call("ready"),
    windowTheme: (dark) => void call("window_theme", { dark }).catch(() => {}),
    undoState: undo.editorChanged,
    finishClose: (quit) => void call("finish_close", { quit }),
  };
}
