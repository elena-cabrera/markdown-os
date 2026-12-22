/**
 * Markdown <-> document conversion with source preservation. No DOM access, so it runs in
 * Node, workers and tests.
 *
 * Guarantees (enforced by tests):
 *  1. serializeMarkdown(parse(text)) === text, byte for byte, for any input.
 *  2. After an edit, only the smallest enclosing unit is rewritten (paragraph, list item,
 *     table row, quote child...). Everything else keeps its original bytes, including line
 *     endings, blank lines, BOM and the final newline.
 *  3. Reverting an edit restores the original bytes.
 *  4. Parsing the output gives the same content (`sameContent`): only how things are written
 *     may differ. What markdown cannot hold is not content: empty or blank paragraphs outside
 *     list items (not written), whitespace at the start or end of a block (dropped), whitespace
 *     at the edges of emphasis or strikethrough (written just outside it), the difference
 *     between a soft break and a space, marks on line breaks, and code marks on atoms.
 *     Known gaps: a footnote reference whose definition is gone becomes text, and a math block
 *     whose TeX has a `$$` line cannot be written.
 */
export { sameContent } from "./equal.ts";
export { type ParsedDocument, type ParseOptions, parseMarkdown } from "./parse.ts";
export { patchFromText, type TextPatch } from "./patch.ts";
export { serializeMarkdown, toMarkdown } from "./serialize.ts";
export type { SourceMap } from "./source.ts";
