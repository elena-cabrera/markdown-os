/** Which blocks can be written right after which, and the lines that would turn into others. */
import type { Node } from "prosemirror-model";
import { blankParagraph } from "./reading.ts";

export interface ChildOptions {
  /** Inside a tight list item: blocks that can follow a paragraph directly are not separated. */
  tight: boolean;
}

export const LIST_TYPES = new Set(["bullet_list", "ordered_list"]);
export const ALTERNATE_MARKER: Record<string, string> = {
  "-": "*",
  "*": "-",
  "+": "-",
  ".": ")",
  ")": ".",
};

/** A list item that starts with an empty line cannot interrupt a paragraph. */
function startsWithText(list: Node): boolean {
  const first = list.firstChild?.firstChild;
  return !!first && !blankParagraph(first);
}

export function canFollowParagraph(node: Node): boolean {
  switch (node.type.name) {
    case "blockquote":
    case "mermaid":
      return true;
    case "bullet_list":
      return startsWithText(node);
    case "ordered_list":
      return node.attrs.start === 1 && startsWithText(node);
    case "code_block":
      return node.attrs.fence !== null;
    case "heading":
      return node.attrs.style === "atx";
    default:
      return false;
  }
}

/** Whether `next` can start on the line after `prev` and still be a block of its own. */
export function canFollow(prev: Node, next: Node): boolean {
  switch (prev.type.name) {
    case "paragraph":
      return canFollowParagraph(next);
    case "blockquote":
      // A quote right under another one continues it.
      return next.type.name !== "blockquote" && canFollowParagraph(next);
    case "heading":
    case "horizontal_rule":
    case "math_block":
    case "mermaid":
      return true;
    case "code_block":
      return prev.attrs.fence !== null;
    case "bullet_list":
    case "ordered_list":
      // Written with another marker (see `listMarker`), a list ends the one above.
      return LIST_TYPES.has(next.type.name) && canFollowParagraph(next);
    default:
      return false;
  }
}

export function needsBlankLine(prev: Node, next: Node, options: ChildOptions): boolean {
  return !options.tight || !canFollow(prev, next);
}

export function ownMarker(list: Node): string {
  return list.type.name === "bullet_list" ? list.attrs.marker : list.attrs.delim;
}

/** `- ---` or `* * *`: a line that a marker and its content turn into a thematic break. */
export function thematicBreak(line: string): boolean {
  return /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line);
}

/** Columns `text` takes when it starts at column `start`. */
export function columns(text: string, start: number): number {
  let col = start;
  for (const ch of text) col += ch === "\t" ? 4 - (col % 4) : 1;
  return col - start;
}
