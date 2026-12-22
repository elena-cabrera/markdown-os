import { downloadFileName } from "../lib/file-names.ts";
import { basename } from "../lib/paths.ts";
import type { App } from "./app-context.ts";

export async function newFile(app: App): Promise<void> {
  const values = await app.dialogs.form({
    title: "New file",
    message: "Enter filename (e.g. notes.md):",
    fields: [{ name: "name", label: "Filename", placeholder: "notes.md" }],
    submitLabel: "Create",
  });
  if (values?.name) await app.workspace.createFile(values.name);
}

export async function createFirstNote(app: App): Promise<void> {
  const values = await app.dialogs.form({
    title: "Create first note",
    message: "Enter a filename for the first markdown note in this folder.",
    fields: [{ name: "name", label: "Filename", value: "Untitled.md" }],
    submitLabel: "Create",
  });
  if (values?.name) await app.workspace.createFile(values.name);
}

export async function renamePath(app: App, path: string, isFile: boolean): Promise<void> {
  const values = await app.dialogs.form({
    title: "Rename",
    message: "Enter a new name:",
    fields: [{ name: "name", label: "Name", value: basename(path) }],
    submitLabel: "Rename",
  });
  if (values) await app.workspace.rename(path, values.name ?? "", isFile);
}

export async function deleteFile(app: App, path: string): Promise<void> {
  const confirmed = await app.dialogs.confirm({
    title: "Delete file",
    message: `Delete "${basename(path)}"? This cannot be undone.`,
    confirmLabel: "Delete",
    danger: true,
  });
  if (confirmed) await app.workspace.remove(path);
}

/** Web "Import": pick markdown files from the computer. */
export function importFromComputer(app: App): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = ".md,.markdown,text/markdown,text/plain";
  input.addEventListener("change", () => {
    void app.workspace.importFiles([...(input.files ?? [])]);
  });
  input.click();
}

/** Web "Download": the active document as a .md file. */
export async function downloadActive(app: App): Promise<void> {
  const doc = app.workspace.active.value;
  if (!doc) return;
  const blob = new Blob([await app.editor.markdown(doc.session)], {
    type: "text/markdown;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = downloadFileName(doc.path.value);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Only web links and mail open, outside the app. */
export function openLink(app: App, href: string): void {
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return;
  }
  if (["http:", "https:", "mailto:"].includes(url.protocol)) app.platform.openExternal(url.href);
}
