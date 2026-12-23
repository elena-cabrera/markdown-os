import type { Os } from "../platform/types.ts";

const KEY_PATTERN =
  /^(?:Ctrl|Control|Alt|Option|Shift|Cmd|Command|Meta|Mod|Esc|Escape|Enter|Return|Tab|Space|Backspace|Delete|Del|Home|End|PageUp|PageDown|F\d{1,2}|[A-Za-z0-9]|[,.`~!@#$%^&*()\-_=+[\]{}\\|;:'"<>/?])$/i;

const KEY_NAMES: Record<string, string> = {
  control: "Ctrl",
  ctrl: "Ctrl",
  escape: "Esc",
  esc: "Esc",
  command: "Cmd",
  cmd: "Cmd",
  meta: "Cmd",
  return: "Enter",
  delete: "Del",
  del: "Del",
  option: "Alt",
};

function keyLabel(key: string, os: Os): string {
  const lower = key.toLowerCase();
  if (lower === "mod") return os === "macos" ? "Cmd" : "Ctrl";
  const named = KEY_NAMES[lower];
  if (named) return named;
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export interface TooltipText {
  label: string;
  keys: string[];
}

/**
 * Splits "Bold (Mod+B)" into a label and key chips. "Mod" becomes Cmd on macOS and Ctrl elsewhere.
 * Text whose parenthesis is not a shortcut stays a plain label.
 */
export function parseTooltip(raw: string, os: Os): TooltipText {
  const text = raw.trim();
  const match = /^(.*?)\s*\(([^)]+)\)$/.exec(text);
  const label = match?.[1]?.trim();
  const parts = match?.[2]?.split("+").map((part) => part.trim()) ?? [];
  if (!label || parts.length === 0 || !parts.every((part) => KEY_PATTERN.test(part))) {
    return { label: text, keys: [] };
  }
  return { label, keys: parts.map((part) => keyLabel(part, os)) };
}

/** "Bold (Mod+B)" as plain text for the platform, e.g. "Bold (Cmd+B)". */
export function shortcutTitle(raw: string, os: Os): string {
  const { label, keys } = parseTooltip(raw, os);
  return keys.length ? `${label} (${keys.join("+")})` : label;
}

/** Cmd on macOS, Ctrl elsewhere. */
export function hasModifier(event: KeyboardEvent, os: Os): boolean {
  return os === "macos" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** `platform` decides when the browser gives it: a user agent can name another system. */
export function detectOs(platform: string, userAgent: string): Os {
  const source = platform || userAgent;
  if (/Mac|iPhone|iPad/i.test(source)) return "macos";
  if (/Win/i.test(source)) return "windows";
  if (/Linux|X11/i.test(source)) return "linux";
  return "other";
}
