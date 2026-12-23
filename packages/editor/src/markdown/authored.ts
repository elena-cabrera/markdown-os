import { type BlockRecord, lineAt, type SourceMap } from "./source.ts";

/** A line of a rewritten block, given what it says now and the author's line it stands for. */
export type AuthoredLine = (text: string, original?: string) => string;

const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*?)[ \t]*$/;

/** Fenced code: every line but a blank one is as far in as its opening fence. */
function codeLine(indent: string): AuthoredLine {
  const removed = new RegExp(`^ {0,${indent.length}}`);
  return (text, original) => {
    if (original !== undefined) {
      if (original.replace(removed, "") === text) return original;
      const fence = OPENING_FENCE.exec(original);
      if (fence && `${fence[1]}${fence[2]}` === text) return original;
    }
    return text && indent + text;
  };
}

/** Indented code: the four columns that make it code are the author's, tabs where they were. */
function indentedLine(first: string): AuthoredLine {
  const columns = (line: string) => /^(?: {0,3}\t| {4})/.exec(line)?.[0];
  return (text, original = first) => text && (columns(original) ?? "    ") + text.slice(4);
}

/**
 * Text: a line that says the same is the author's, spaces at its ends and all (but not two at
 * the end, which may be a hard break the edit took away); another keeps its indentation.
 */
function textLine(text: string, original?: string): string {
  if (original === undefined || /^ *\t/.test(original)) return text;
  if (original.trim() === text && !original.endsWith("  ")) return original;
  return (/^ */.exec(original)?.[0] ?? "") + text;
}

/**
 * How the lines of a block written again where it was keep what the author wrote around what
 * they say, so that only the lines the edit changed differ. Null for blocks of raw source,
 * which hold their spaces themselves.
 */
export function authoredLines(record: BlockRecord, source: SourceMap): AuthoredLine | null {
  const { node } = record;
  if (node.type.name === "paragraph" || node.type.name === "heading") return textLine;
  const { rest, col } = lineAt(source, record.parent, record.start);
  if (node.attrs.fence) return codeLine(/^ {0,3}(?=[`~])/.exec(rest)?.[0] ?? "");
  // A tab reaches the next multiple of four columns.
  return node.type.name === "code_block" && col % 4 === 0 ? indentedLine(rest) : null;
}
