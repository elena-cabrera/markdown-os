import type { Mermaid } from "mermaid";
import type { ThemeId } from "../../types.ts";
import { LruCache } from "../lru.ts";

export type DiagramResult = { svg: string; width: number; height: number } | { error: string };

const mermaidTheme: Record<ThemeId, "default" | "dark" | "neutral"> = {
  light: "default",
  dark: "dark",
  dracula: "dark",
  "nord-light": "neutral",
  "nord-dark": "dark",
  lofi: "neutral",
};

let library: Promise<Mermaid> | null = null;
/** Rendered SVGs are large: keep the last few dozen. */
const cache = new LruCache<string, Promise<DiagramResult>>(40);
let nextId = 0;

/**
 * Mermaid reads `[a{b}]` as a rhombus. Quote square-bracket labels containing braces in
 * flowcharts so they stay labels.
 */
export function normalizeMermaidSource(source: string): string {
  if (!/^\s*(flowchart|graph)\b/.test(source)) return source;
  return source.replace(/\[([^\]"\n]*[{}][^\]"\n]*)\]/g, (_, label: string) => `["${label}"]`);
}

/** Render a diagram with mermaid, loaded on first use. Cached by theme and source. */
export function renderDiagram(source: string, theme: ThemeId): Promise<DiagramResult> {
  const key = `${theme}\u0000${source}`;
  let result = cache.get(key);
  if (!result) {
    result = render(source, theme);
    cache.set(key, result);
  }
  return result;
}

async function render(source: string, theme: ThemeId): Promise<DiagramResult> {
  library ??= import("mermaid").then((module) => module.default);
  const mermaid = await library;
  try {
    const { svg, width, height } = await mermaid.render(
      `md-mermaid-${nextId++}`,
      normalizeMermaidSource(source),
      {
        config: {
          theme: mermaidTheme[theme],
          securityLevel: "strict",
          fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        },
      },
    );
    return { svg, width, height };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
