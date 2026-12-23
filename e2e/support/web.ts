import type { Download, Page } from "@playwright/test";

/**
 * Stores `files` in the browser the way v1 did (IndexedDB "markdown-os-web" v1, store "files"),
 * before the app first loads.
 */
export async function seedBrowserStorage(page: Page, files: Record<string, string>): Promise<void> {
  await page.goto("favicon.svg");
  await page.evaluate(
    (entries) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("markdown-os-web", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("files", { keyPath: "path" });
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("files", "readwrite");
          for (const [path, content] of entries) {
            const updatedAt = new Date(Date.UTC(2025, 0, 1)).toISOString();
            tx.objectStore("files").put({
              path,
              content,
              updatedAt,
              storageStatus: "saved",
              readOnly: false,
            });
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    Object.entries(files),
  );
}

/** The markdown of the active document, through the header's Download button. */
export async function downloadActive(page: Page): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download markdown file" }).click(),
  ]);
  return { name: download.suggestedFilename(), text: await textOf(download) };
}

async function textOf(download: Download): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
