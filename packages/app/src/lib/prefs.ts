/** localStorage keys kept from v1, so existing users keep their settings. */
export const PREF_KEYS = {
  theme: "markdown-os-theme",
  sidebarCollapsed: "markdown-os-sidebar-collapsed",
  fileTreeCollapsed: "markdown-os-file-tree-collapsed",
  tocCollapsed: "markdown-os-toc-collapsed",
  dismissedUpdate: "markdown-os-dismissed-update",
} as const;

export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode, quota); the setting then lasts for this session.
  }
}

export function readFlag(key: string): boolean {
  return readPref(key) === "true";
}

export function writeFlag(key: string, value: boolean): void {
  writePref(key, String(value));
}
