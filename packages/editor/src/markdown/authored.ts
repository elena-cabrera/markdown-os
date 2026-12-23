import { type BlockRecord, lineAt, type SourceMap } from "./source.ts";

/** A line of a rewritten block, given what it says now and the author's line it stands for. */
export type AuthoredLine = (text: string, original?: string) => string;

const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*?)[ \t]*$/;

/**
 * Fenced code: every line but a blank one is as far in as its opening fence. The parser took up
 * to that many columns off each line, `col` being where the lines start, and kept what a tab
 * crossing that edge had left as spaces.
 */
function codeLine(indent: string, col: number): AuthoredLine {
  const content = (line: string) => {
    let i = 0;
    let width = 0;
    while (width < indent.length && /[ \t]/.test(line[i] ?? ""))
      width += line[i++] === "\t" ? 4 - ((col + width) % 4) : 1;
    return " ".repeat(Math.max(0, width - indent.length)) + line.slice(i);
  };
  return (text, original) => {
    if (original !== undefined) {
      if (content(original) === text) return original;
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
 * Text: a line that says the same is the author's, spaces and tabs at its ends and all (but not
 * two spaces at the end, which may be a hard break the edit took away); another keeps its
 * indentation, unless a tab makes it and the words changed.
 */
function textLine(text: string, original?: string): string {
  if (original === undefined) return text;
  if (original.trim() === text && !original.endsWith("  ")) return original;
  const lead = /^[ \t]*/.exec(original)?.[0] ?? "";
  return lead.includes("\t") && original.trim() !== text.trim() ? text : lead + text;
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
  if (node.attrs.fence) return codeLine(/^ {0,3}(?=[`~])/.exec(rest)?.[0] ?? "", col);
  // A tab reaches the next multiple of four columns.
  return node.type.name === "code_block" && col % 4 === 0 ? indentedLine(rest) : null;
}
