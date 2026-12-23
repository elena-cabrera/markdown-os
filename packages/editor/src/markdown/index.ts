/**
 * Markdown <-> document conversion with source preservation. No DOM access, so it runs in
 * Node, workers and tests.
 *
 * Guarantees (enforced by tests):
 *  1. serializeMarkdown(doc, source) === text, byte for byte, for the `doc` and `source`
 *     parseMarkdown(text) gives, for any input.
 *  2. After an edit, only the smallest enclosing unit is rewritten (paragraph, list item,
 *     table row, quote child...). Everything else keeps its original bytes, including line
 *     endings, blank lines, BOM and the final newline. Line breaks written anew take the
 *     file's own line ending.
 *  3. Reverting an edit restores the original bytes.
 *  4. The serializer checks itself (`settle.ts`): it reads back the blocks it wrote anew, with
 *     the blocks next to them, and each block that does not read as the document climbs a
 *     ladder: as first written (the smallest diff), a loose list with its items apart,
 *     canonical style, and last canonical plain text with every escape (`plain.ts`), which
 *     keeps every visible character and gives up only formatting. Plain text is the last
 *     resort, not a proof: a block that still misreads there is saved as it is, and the fuzz
 *     suite is what finds such blocks (each found so far was a wrong rule in `adjacency.ts`).
 *     The check reads the top-level blocks around the edit whole, so its cost grows with their
 *     size (a long list or table is read in full).
 *  5. Reading the output gives what `expectedReading` (`reading.ts`) says markdown can hold of
 *     the document, compared with `sameContent`: only how things are written may differ. What
 *     markdown cannot hold is listed there, one rule each (blank paragraphs, whitespace at the
 *     edges of a block or of emphasis, footnote references whose definition is gone, raw HTML
 *     or definitions that would not read as themselves, inline math or HTML with no source, a
 *     table's first row as its header, the alignment of a cell outside its column, a tight list
 *     whose blocks cannot all sit with no blank line between them). `sameContent` adds the
 *     indentation of raw HTML and definitions that means nothing, a carriage return in code or
 *     math, which markdown holds only as a line break, a TeX comment ending a line of inline
 *     math that must sit on one line (TeX ignores it), and a vertical tab at the edge of a cell,
 *     which the table trims and no character reference writes. Raw HTML left open is closed
 *     (`html-block.ts`), so the blocks after it stay blocks.
 *  A document patched with patchFromText serializes to the new text exactly, and edits after
 *  it go through the same checks (the fuzz suite's `patch` mode).
 */
export { sameContent } from "./equal.ts";
export { type ParsedDocument, type ParseOptions, parseMarkdown } from "./parse.ts";
export { patchFromText, type TextPatch } from "./patch.ts";
export { serializeMarkdown, toMarkdown } from "./serialize.ts";
export type { SourceMap } from "./source.ts";
