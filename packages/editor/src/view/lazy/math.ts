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
