import type { Node } from "prosemirror-model";
import { writableTex } from "./equal.ts";
import type { EscapeLevel } from "./escape.ts";
import { fencedCode, openingFence } from "./fence.ts";
import { type InlineContext, inlineMarkdown } from "./inline-serialize.ts";
import { lineFeeds } from "./lines.ts";
import { parseMarkdown } from "./parse.ts";
import { expectedReading, readsAsExpected } from "./reading.ts";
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

/** Whether `markdown` parses as exactly one block, the one `node` reads as (see `reading.ts`). */
function parsesAs(markdown: string, node: Node, source: SourceMap): boolean {
  const expected = expectedReading(node, source.env.footnotes ?? new Set());
  const { doc } = parseMarkdown(markdown, { records: false, env: source.env });
  return !!expected && doc.childCount === 1 && readsAsExpected(doc.child(0), expected);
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
  if (!record || original?.type !== node.type) return style;
  const level = original.attrs.level as number;
  if (original.attrs.style === "setext") {
    if (level === node.attrs.level)
      style.underline = lineAt(source, record.parent, record.end - 1).rest.trim();
    return style;
  }
  const line = lineAt(source, record.parent, record.start).rest;
  const found =
    /^ {0,3}#{1,6}([ \t]+)(?:.*?)([ \t]+)(#+)[ \t]*$/.exec(line) ??
    /^ {0,3}#{1,6}([ \t]+)/.exec(line);
  if (found) {
    style.spacing = found[1] as string;
    // Closing hashes as many as the level's take the new level's number.
    const hashes = found[3] ?? "";
    const closing = hashes.length === level ? "#".repeat(node.attrs.level) : hashes;
    style.closing = hashes ? `${found[2]}${closing}` : "";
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
  const open = openingFence(text, info, fence);
  return fencedCode(text, info, fence, closingFence(record, node, source, open));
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
  const text = lineFeeds(node.textContent);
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
  const tex = writableTex(node.attrs.tex as string);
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
        lineFeeds(node.attrs.code),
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
      return lineFeeds(node.attrs.html);
    case "source_block":
      return lineFeeds(node.attrs.source);
    default:
      return "";
  }
}
