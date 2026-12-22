import type { BlockRecord } from "./source.ts";

/**
 * Output is built from chunks that stay references to original lines for as long as possible,
 * so untouched content is copied, never re-rendered.
 *
 * - `lines`: original lines `[from, to)` as seen inside `level` (the container they belong to).
 * - `text`: new text. When `line` is set, it is a single line standing for original line `line`
 *   inside `level`, so containers can still give it its original prefix.
 */
export type LinesChunk = { kind: "lines"; level: BlockRecord | null; from: number; to: number };
export type Chunk =
  LinesChunk | { kind: "text"; text: string; level: BlockRecord | null; line: number };

export function firstLineOrigin(chunk: Chunk | undefined): number {
  if (!chunk) return -1;
  return chunk.kind === "lines" ? chunk.from : chunk.line;
}
