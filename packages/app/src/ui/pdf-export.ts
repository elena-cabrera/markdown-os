import { pdfFileName } from "../lib/file-names.ts";
import type { App } from "./app-context.ts";
import { fitTablesToPage } from "./print-tables.ts";

/** Print the active document: a light, static copy goes into #print-root for `@media print`. */
export async function exportPdf(app: App): Promise<void> {
  const { workspace, editor, platform, status, layout } = app;
  const doc = workspace.active.value;
  if (!doc || layout.exporting.value) return;
  layout.exporting.value = true;
  const before = status.snapshot();
  status.saving("Exporting PDF...");
  const root = document.createElement("div");
  root.id = "print-root";
  root.dataset.theme = "light";
  try {
    root.append(await editor.renderForPrint(doc.session));
    document.body.append(root);
    fitTablesToPage(root);
    const done = await platform.exportPdf(pdfFileName(document.title));
    if (done) status.saved("PDF exported");
    else status.restore(before);
  } catch {
    status.error("PDF export failed");
  } finally {
    root.remove();
    layout.exporting.value = false;
  }
}
