/** What inline content is written from: the source a `literal` mark keeps, or none for an atom. */
import type { Node } from "prosemirror-model";
import { isAsciiPunct } from "./escape.ts";
import { md } from "./md.ts";

function decodeLiteral(src: string): string {
  if (src.length === 2 && src[0] === "\\" && isAsciiPunct(src[1] as string)) return src.slice(1);
  return src.startsWith("&") ? md.utils.unescapeAll(src) : src;
}

/** Source for text carrying the literal mark, when the text is still what the source means. */
export function literalSource(node: Node): string | null {
  const literal = node.marks.find((mark) => mark.type.name === "literal");
  // Only text has a source: a line break typed beside escaped text can carry the mark too.
  if (!literal || !node.isText) return null;
  const src = literal.attrs.src as string;
  // A backslash that escapes nothing would escape what comes after it.
  if (src === "\\") return null;
  const meaning = decodeLiteral(src);
  const text = node.text as string;
  if (!meaning || text.length % meaning.length !== 0) return null;
  const count = text.length / meaning.length;
  return meaning.repeat(count) === text ? src.repeat(count) : null;
}

/** An inline atom with no source, which shows nothing and has no markdown. */
export function sourceless(node: Node): boolean {
  return (
    (node.type.name === "math_inline" && node.attrs.tex === "") ||
    (node.type.name === "html_inline" && node.attrs.html === "")
  );
}
