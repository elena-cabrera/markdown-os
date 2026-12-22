import type { ThemeId } from "@markdown-os/editor";
import { signal } from "@preact/signals";
import { PREF_KEYS, readPref, writePref } from "../lib/prefs.ts";

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  /** Swatch colours, in the order v1 showed them. */
  dots: [string, string, string, string];
}

export const THEMES: readonly ThemeInfo[] = [
  { id: "light", name: "Default Light", dots: ["#f5f5f5", "#1a1a1a", "#666666", "#e8e8e8"] },
  { id: "dark", name: "Default Dark", dots: ["#121212", "#e0e0e0", "#a0a0a0", "#2a2a2a"] },
  { id: "dracula", name: "Dracula", dots: ["#282a36", "#f8f8f2", "#bd93f9", "#ff79c6"] },
  { id: "nord-light", name: "Nord Light", dots: ["#eceff4", "#2e3440", "#5e81ac", "#81a1c1"] },
  { id: "nord-dark", name: "Nord Dark", dots: ["#2e3440", "#eceff4", "#88c0d0", "#5e81ac"] },
  { id: "lofi", name: "Lofi", dots: ["#f5f5f5", "#333333", "#555555", "#d4d4d4"] },
];

export function isThemeId(value: string | null): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

export function themeInfo(id: ThemeId): ThemeInfo {
  return THEMES.find((theme) => theme.id === id) ?? (THEMES[0] as ThemeInfo);
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * The theme in use. Until the user picks one it follows the system, like index.html's boot
 * script; a pick is saved in `markdown-os-theme`.
 */
export class ThemeStore {
  readonly current = signal<ThemeId>("light");
  private readonly listeners = new Set<(theme: ThemeId) => void>();

  constructor() {
    const saved = readPref(PREF_KEYS.theme);
    const media = matchMedia(DARK_QUERY);
    this.apply(isThemeId(saved) ? saved : media.matches ? "dark" : "light");
    media.addEventListener("change", (event) => {
      if (!isThemeId(readPref(PREF_KEYS.theme))) this.apply(event.matches ? "dark" : "light");
    });
  }

  choose(theme: ThemeId): void {
    writePref(PREF_KEYS.theme, theme);
    this.apply(theme);
  }

  onChange(listener: (theme: ThemeId) => void): void {
    this.listeners.add(listener);
  }

  private apply(theme: ThemeId): void {
    this.current.value = theme;
    document.documentElement.dataset.theme = theme;
    for (const listener of this.listeners) listener(theme);
  }
}
