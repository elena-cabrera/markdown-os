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
 *  4. The serializer checks itself (`settle.ts`): it reads back the blocks it wrote anew, with
 *     the block after them, and each block that does not read as the document climbs a ladder
 *     until it does: as first written (the smallest diff), canonical style, canonical style
 *     with every escape, and last plain text (`plain.ts`), which keeps every visible character
 *     and gives up only formatting. The check costs work in proportion to the edit.
 *  5. Reading the output gives what `expectedReading` (`reading.ts`) says markdown can hold of
 *     the document, compared with `sameContent`: only how things are written may differ. What
 *     markdown cannot hold is listed there, one rule each (blank paragraphs, whitespace at the
 *     edges of a block or of emphasis, footnote references whose definition is gone, raw HTML
 *     or definitions that would not read as themselves, empty inline math, the alignment of a
 *     cell outside its column).
 *  A document patched with patchFromText serializes to the new text exactly, and edits after
 *  it go through the same checks (the fuzz suite's `patch` mode).
 */
export { sameContent } from "./equal.ts";
export { type ParsedDocument, type ParseOptions, parseMarkdown } from "./parse.ts";
export { patchFromText, type TextPatch } from "./patch.ts";
export { serializeMarkdown, toMarkdown } from "./serialize.ts";
export type { SourceMap } from "./source.ts";
