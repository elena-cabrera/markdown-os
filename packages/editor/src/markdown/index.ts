/**
 * Markdown <-> document conversion with source preservation. No DOM access, so it runs in
 * Node, workers and tests.
 *
 * Guarantees (enforced by tests):
 *  1. serialize(parse(text)) === text, byte for byte, for any input.
 *  2. After an edit, only the smallest enclosing unit is rewritten (paragraph, list item,
 *     table row, quote child...). Everything else keeps its original bytes, including line
 *     endings, blank lines, BOM and the final newline.
 *  3. Reverting an edit restores the original bytes.
 */
export { type ParsedDocument, parseMarkdown } from "./parse.ts";
export { serializeMarkdown } from "./serialize.ts";
export type { SourceMap } from "./source.ts";
