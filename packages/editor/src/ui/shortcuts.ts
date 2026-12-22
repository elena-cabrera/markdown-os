/** True on macOS and iOS, where "Mod" is Cmd. */
export const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform ?? "");

export const isWindows = typeof navigator !== "undefined" && /Win/.test(navigator.platform ?? "");

const macSymbols: Record<string, string> = { Mod: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃" };

/** "Mod-Shift-x" → "⌘⇧X" on macOS, "Ctrl+Shift+X" elsewhere. */
export function formatShortcut(keys: string, mac = isMac): string {
  const parts = keys.split("-").map((part) => (part.length === 1 ? part.toUpperCase() : part));
  if (mac) return parts.map((part) => macSymbols[part] ?? part).join("");
  return parts.map((part) => (part === "Mod" ? "Ctrl" : part)).join("+");
}

/** Tooltip text in the app's "Label (Keys)" format. */
export function tooltip(label: string, keys?: string): string {
  return keys ? `${label} (${formatShortcut(keys)})` : label;
}

export function isModClick(event: MouseEvent | KeyboardEvent): boolean {
  return isMac ? event.metaKey : event.ctrlKey;
}
