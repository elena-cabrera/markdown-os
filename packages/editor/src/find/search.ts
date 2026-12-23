import type { Node } from "prosemirror-model";

export interface Match {
  from: number;
  to: number;
}

/** An inline atom in the text searched: a newline in the file reads as a space, others never match. */
const leafText = (leaf: Node) => (leaf.type.name === "soft_break" ? " " : "\ufffc");

/**
 * Case-insensitive literal matches of `query` in the textblocks between `from` and `to`.
 * Each textblock is searched as plain text with formatting ignored, so a match can span bold
 * and links. Inline atoms (images, math) count as one character that never matches.
 */
export function findInRange(doc: Node, needle: string, from = 0, to = doc.content.size): Match[] {
  const matches: Match[] = [];
  if (!needle) return matches;
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const text = node.textBetween(0, node.content.size, undefined, leafText);
    const haystack = lower(text);
    const start = pos + 1;
    for (
      let index = haystack.indexOf(needle);
      index >= 0;
      index = haystack.indexOf(needle, index + needle.length)
    ) {
      matches.push({ from: start + index, to: start + index + needle.length });
    }
    return false;
  });
  return matches;
}

/** Lower case that keeps string length, so offsets still match document positions. */
export function lower(text: string): string {
  const result = text.toLowerCase();
  if (result.length === text.length) return result;
  let out = "";
  for (const char of text) {
    const l = char.toLowerCase();
    out += l.length === char.length ? l : char;
  }
  return out;
}

/** Index of the first match that starts at or after `pos` (wrapping to 0). */
export function firstMatchFrom(matches: Match[], pos: number): number {
  let low = 0;
  let high = matches.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((matches[mid]?.from ?? 0) < pos) low = mid + 1;
    else high = mid;
  }
  return low < matches.length ? low : 0;
}
