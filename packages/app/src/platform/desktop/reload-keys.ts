/**
 * WebView2 reloads the page on F5 and Ctrl+R, as a browser does. In an app that would only lose
 * the undo history, and the edits that could not be saved.
 */
export function blockReloadKeys(): void {
  window.addEventListener("keydown", (event) => {
    if (isReloadKey(event)) event.preventDefault();
  });
}

export function isReloadKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey">): boolean {
  if (event.key === "F5") return true;
  return event.ctrlKey && !event.altKey && event.key.toLowerCase() === "r";
}
