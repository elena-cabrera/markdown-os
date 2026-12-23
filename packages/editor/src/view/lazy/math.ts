import type katex from "katex";
import { LruCache } from "../lru.ts";

export type MathResult = { html: string } | { error: string };

let library: Promise<typeof katex> | null = null;
const cache = new LruCache<string, MathResult>(500);

function loadKatex(): Promise<typeof katex> {
  library ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([module]) => module.default,
  );
  return library;
}

let allFaces = false;

/**
 * Loads every KaTeX face at once. WebKit styles and lays out the whole page again each time a
 * web font arrives (about 200 ms in a 1 MB document), and KaTeX's faces would otherwise arrive
 * one by one, as formulas that need them scroll into view.
 */
export function loadAllMathFonts() {
  if (allFaces) return;
  allFaces = true;
  void loadKatex().then(() => {
    for (const face of document.fonts) {
      if (face.status === "unloaded" && face.family.replace(/"/g, "").startsWith("KaTeX"))
        face.load().catch(() => {});
    }
  });
}

/** Render TeX with KaTeX, loaded on first use. Results are cached by mode and source. */
export async function renderMath(tex: string, displayMode: boolean): Promise<MathResult> {
  const key = `${displayMode ? "D" : "I"}${tex}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const lib = await loadKatex();
  let result: MathResult;
  try {
    result = {
      html: lib.renderToString(tex, { displayMode, throwOnError: true, output: "htmlAndMathml" }),
    };
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) };
  }
  cache.set(key, result);
  return result;
}
