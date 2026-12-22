import type { Node } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";
import type { HeadingInfo } from "../types.ts";

/**
 * GitHub-style anchor: lower case, letters (any script), digits, `-` and `_` kept, spaces
 * become `-`. Empty headings get "section".
 */
export function slugify(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");
  return slug || "section";
}

/** Every heading in document order, with unique slugs (`a`, `a-2`, `a-3`). */
export function collectHeadings(doc: Node): HeadingInfo[] {
  const headings: HeadingInfo[] = [];
  const used = new Map<string, number>();
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const text = node.textContent;
      const base = slugify(text);
      const count = (used.get(base) ?? 0) + 1;
      used.set(base, count);
      headings.push({
        level: node.attrs.level,
        text,
        slug: count === 1 ? base : `${base}-${count}`,
        pos,
      });
      return false;
    }
    // Headings only live in blocks that contain blocks.
    return !node.isTextblock && !node.isAtom;
  });
  return headings;
}

export function sameOutline(a: HeadingInfo[], b: HeadingInfo[]): boolean {
  return (
    a.length === b.length && a.every((h, i) => h.level === b[i]?.level && h.text === b[i]?.text)
  );
}

/**
 * Whether `tr` may have changed the outline: it touched a heading, before or after the edit.
 * Plain typing in a paragraph is cheap to rule out: only the changed ranges are looked at.
 */
export function touchesHeadings(tr: Transaction): boolean {
  let touched = false;
  const inverse = tr.mapping.invert();
  tr.mapping.maps.forEach((map, index) => {
    const rest = tr.mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      if (touched) return;
      const from = rest.map(newStart, -1);
      const to = rest.map(newEnd, 1);
      touched =
        hasHeading(tr.doc, from, to) ||
        hasHeading(tr.before, inverse.map(from, -1), inverse.map(to, 1));
    });
  });
  return touched;
}

function hasHeading(doc: Node, from: number, to: number): boolean {
  let found = false;
  const end = Math.min(to, doc.content.size);
  doc.nodesBetween(Math.max(0, Math.min(from, end)), end, (node) => {
    if (found) return false;
    if (node.type.name === "heading") found = true;
    return !found && !node.isTextblock;
  });
  return found;
}
