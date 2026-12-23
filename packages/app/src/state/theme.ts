import type { ThemeId } from "@markdown-os/editor";
import { signal } from "@preact/signals";
import { PREF_KEYS, readPref, writePref } from "../lib/prefs.ts";

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  dark: boolean;
}

export const THEMES: readonly ThemeInfo[] = [
  { id: "light", name: "Default Light", dark: false },
  { id: "dark", name: "Default Dark", dark: true },
  { id: "dracula", name: "Dracula", dark: true },
  { id: "nord-light", name: "Nord Light", dark: false },
  { id: "nord-dark", name: "Nord Dark", dark: true },
  { id: "lofi", name: "Lofi", dark: false },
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

  /** Whether the user picked the theme in use, rather than it following the system. */
  get picked(): boolean {
    return isThemeId(readPref(PREF_KEYS.theme));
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
