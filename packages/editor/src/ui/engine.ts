/**
 * Whether `content-visibility: auto` speeds up editing. In Chromium it does (a keystroke in a
 * 1 MB document drops from about 14 ms to 4 ms); in WebKit it is far slower (about 240 ms per
 * keystroke against 10 ms without it), so Safari and the macOS webview render everything.
 */
export const skipsOffscreenBlocks =
  typeof navigator !== "undefined" && !navigator.vendor.startsWith("Apple");
