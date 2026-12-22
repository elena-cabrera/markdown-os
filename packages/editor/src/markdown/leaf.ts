import type { Node } from "prosemirror-model";
import { sameContent } from "./equal.ts";
import type { EscapeLevel } from "./escape.ts";
import { type InlineContext, inlineMarkdown } from "./inline-serialize.ts";
import { parseMarkdown } from "./parse.ts";
import { type BlockRecord, lineAt, type SourceMap } from "./source.ts";

const LEVELS: EscapeLevel[] = [0, 1, 2];

/**
 * Inline markdown for `node` with as few escapes as possible: each escape level is tried until
 * `check` accepts the output (the most thorough level is used regardless).
 */
export function checkedInline(
  node: Node,
  context: InlineContext,
  source: SourceMap,
  check: (markdown: string) => boolean,
): string {
  let text = "";
  for (const level of LEVELS) {
    text = inlineMarkdown(node, context, level, source.env);
    if (level === 2 || check(text)) break;
  }
  return text;
}

/** Whether `markdown` parses as exactly one block equal to `node`. */
export function parsesAs(markdown: string, node: Node, source: SourceMap): boolean {
  const { doc } = parseMarkdown(markdown, { records: false, env: source.env });
  return doc.childCount === 1 && sameContent(doc.child(0), node);
}

function paragraph(node: Node, source: SourceMap): string {
  if (node.content.size === 0) return "";
  return checkedInline(node, "block", source, (text) => parsesAs(text, node, source));
}

interface HeadingStyle {
  spacing: string;
  closing: string;
  underline: string | null;
}

function headingStyle(record: BlockRecord | null, node: Node, source: SourceMap): HeadingStyle {
  const style: HeadingStyle = { spacing: " ", closing: "", underline: null };
  const original = record?.node;
  if (!record || original?.type !== node.type || original.attrs.level !== node.attrs.level)
    return style;
  if (original.attrs.style === "setext") {
    style.underline = lineAt(source, record.parent, record.end - 1).rest.trim();
    return style;
  }
  const line = lineAt(source, record.parent, record.start).rest;
  const found = /^ {0,3}#{1,6}([ \t]+)(?:.*?)([ \t]+#+[ \t]*)?$/.exec(line);
  if (found) {
    style.spacing = found[1] as string;
    style.closing = (found[2] ?? "").trimEnd();
  }
  return style;
}

function heading(node: Node, record: BlockRecord | null, source: SourceMap): string {
  const level = node.attrs.level as number;
  const style = headingStyle(record, node, source);
  if (node.attrs.style === "setext" && level <= 2) {
    const underline = style.underline ?? (level === 1 ? "===" : "---");
    const setext = (text: string) => parsesAs(`${text}\n${underline}`, node, source);
    const content = checkedInline(node, "block", source, setext);
    // Some headings cannot be underlined (nothing to underline, or `a|b` over `---` is a table).
    if (content.trim() && setext(content)) return `${content}\n${underline}`;
  }
  const hashes = "#".repeat(level);
  const content = checkedInline(node, "heading", source, (text) =>
    parsesAs(`${hashes} ${text}`, node, source),
  );
  return content ? `${hashes}${style.spacing}${content}${style.closing}` : hashes;
}

/** Longest run of `char` opening a line of `text` (what a fence must be longer than). */
function longestFenceLike(text: string, char: string): number {
  let longest = 0;
  const pattern = char === "`" ? /^ {0,3}(`{3,})/gm : /^ {0,3}(~{3,})/gm;
  for (const found of text.matchAll(pattern))
    longest = Math.max(longest, (found[1] as string).length);
  return longest;
}

/** The line that closes the fenced block parsed as `record`, or null if it ran to the end. */
function closingLine(record: BlockRecord, source: SourceMap, open: string): string | null {
  if (record.end - record.start < 2) return null;
  const last = lineAt(source, record.parent, record.end - 1).rest.trim();
  return last.length >= open.length && last === (open[0] as string).repeat(last.length)
    ? last
    : null;
}

function closingFence(
  record: BlockRecord | null,
  node: Node,
  source: SourceMap,
  open: string,
): string {
  return (record?.node.type === node.type && closingLine(record, source, open)) || open;
}

/**
 * The fence a block written from `record`'s original lines lacks: a fenced block with no closing
 * line runs to the end of its container, so nothing can follow it until it is closed.
 */
export function missingFence(record: BlockRecord, source: SourceMap): string | null {
  const fence = record.node.attrs.fence as string | null | undefined;
  if (!fence) return null;
  return closingLine(record, source, fence) === null ? fence : null;
}

function fenced(
  text: string,
  info: string,
  fence: string,
  record: BlockRecord | null,
  node: Node,
  source: SourceMap,
): string {
  let char = fence[0] === "~" ? "~" : "`";
  if (char === "`" && info.includes("`")) char = "~";
  const size = Math.max(char === fence[0] ? fence.length : 3, longestFenceLike(text, char) + 1, 3);
  const open = char.repeat(size);
  const close = closingFence(record, node, source, open);
  return `${open}${info}\n${text ? `${text}\n` : ""}${close}`;
}

function indentable(text: string): boolean {
  const lines = text.split("\n");
  return (
    text.trim() !== "" &&
    (lines[0] as string).trim() !== "" &&
    (lines[lines.length - 1] as string).trim() !== ""
  );
}

function codeBlock(
  node: Node,
  record: BlockRecord | null,
  source: SourceMap,
  indentedJoins: boolean,
): string {
  const text = node.textContent;
  const { fence, info } = node.attrs as { fence: string | null; info: string };
  if (fence === null && info === "" && !indentedJoins && indentable(text)) {
    return text
      .split("\n")
      .map((line) => (line ? `    ${line}` : ""))
      .join("\n");
  }
  return fenced(text, info, fence ?? "```", record, node, source);
}

function mathBlock(node: Node, record: BlockRecord | null): string {
  const tex = node.attrs.tex as string;
  const singleLine = record?.node.type === node.type && record.end - record.start === 1;
  if (singleLine && tex && !tex.includes("\n") && !tex.includes("$$")) return `$$${tex}$$`;
  return tex ? `$$\n${tex}\n$$` : "$$\n$$";
}

export interface LeafOptions {
  /** An indented code block would join the block before it (a list or indented code). */
  indentedJoins: boolean;
}

/** Markdown for a leaf block, lines joined with `\n`; "" for an empty paragraph. */
export function leafMarkdown(
  node: Node,
  record: BlockRecord | null,
  source: SourceMap,
  options: LeafOptions,
): string {
  switch (node.type.name) {
    case "paragraph":
      return paragraph(node, source);
    case "heading":
      return heading(node, record, source);
    case "code_block":
      return codeBlock(node, record, source, options.indentedJoins);
    case "mermaid":
      return fenced(
        node.attrs.code,
        node.attrs.info || "mermaid",
        node.attrs.fence || "```",
        record,
        node,
        source,
      );
    case "math_block":
      return mathBlock(node, record);
    case "horizontal_rule":
      return node.attrs.markup || "---";
    case "html_block":
      return node.attrs.html;
    case "source_block":
      return node.attrs.source;
    default:
      return "";
  }
}
