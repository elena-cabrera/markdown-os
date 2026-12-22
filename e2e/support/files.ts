import type { Locator, Page } from "@playwright/test";

/** A 2x2 PNG. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DwnwGMgRQAH+4D/dJQfRoAAAAASUVORK5CYII=",
  "base64",
);

export interface DroppedFile {
  name: string;
  type: string;
  /** Base64 of the bytes. */
  data: string;
}

export function markdownFile(name: string, text: string): DroppedFile {
  return { name, type: "text/markdown", data: Buffer.from(text).toString("base64") };
}

export function pngFile(name: string): DroppedFile {
  return { name, type: "image/png", data: PNG.toString("base64") };
}

/**
 * Drag `files` from the desktop onto `target`, as the OS does: dragenter, dragover, then drop,
 * at the target's centre.
 */
export async function dropFiles(target: Locator, files: DroppedFile[]): Promise<void> {
  await target.evaluate((element, list) => {
    const transfer = new DataTransfer();
    for (const file of list) {
      const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
    }
    const box = element.getBoundingClientRect();
    const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
    for (const type of ["dragenter", "dragover", "drop"]) {
      element.dispatchEvent(
        new DragEvent(type, { ...at, bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
    }
  }, files);
}

/** Paste `files` into the focused element, as Cmd+V with an image on the clipboard does. */
export async function pasteFiles(page: Page, files: DroppedFile[]): Promise<void> {
  await page.evaluate((list) => {
    const transfer = new DataTransfer();
    for (const file of list) {
      const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
    }
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: transfer,
    });
    document.activeElement?.dispatchEvent(event);
  }, files);
}
