/**
 * Backslash escaping of plain text. Three levels, tried in order by the serializer until the
 * output parses back to the same content:
 *  0. only what is always needed (backslashes before punctuation, block syntax at line starts);
 *  1. also characters that could start syntax in their context (`*`, `_` that can open or close,
 *     brackets, backticks, `$`, tags, entities, autolink shapes);
 *  2. every character with a meaning in markdown.
 */
import { md } from "./md.ts";

export type EscapeLevel = 0 | 1 | 2;

export interface TextContext {
  level: EscapeLevel;
  /** Inside a table cell: `|` always needs escaping. */
  table: boolean;
  /** Brackets need escaping: inside link text or image alt, unless they pair up there. */
  brackets: boolean;
  /** The text starts a line of a paragraph or setext heading. */
  lineStart: boolean;
  /** That line goes on from the one above, where only a list starting at 1 can begin. */
  continuation?: boolean;
  /** The text ends its line. */
  lineEnd: boolean;
  /** Character written just before the text ("" at the start of the block). */
  prev: string;
  /** Character written just after the text ("" when unknown or at the end). */
  next: string;
  /** Plain text around it in the same line, which an autolink can run into. */
  around?: { before: string; after: string };
}

const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const ENTITY = /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/;
const TAG_START = /[A-Za-z/!?]/;
/** Whatever comes before: a letter there may end up written as a character reference. */
const AUTOLINK_SHAPE = /(?:https?|mailto)(?=:)|www(?=\.)|[^\s@]@(?=[^\s@]+\.)/gi;

/** Whitespace as emphasis sees it, which is not all Unicode whitespace (U+FEFF is a letter). */
export function isFlankingSpace(ch: string): boolean {
  return md.utils.isWhiteSpace(ch.codePointAt(0) as number);
}

export function isAsciiPunct(ch: string): boolean {
  return ch.length === 1 && ASCII_PUNCT.test(ch);
}

/** Index of the character to escape so a line starting with `text` stays paragraph text. */
function lineStartEscape(text: string, lineEnd: boolean, continuation: boolean): number {
  if (
    /^(?:#{1,6}(?:[ \t]|$)|>|[-+*](?:[ \t]|$)|`{3,}|~{3,}|\$\$|<[A-Za-z/!?]|\[\^?[^\]]*\]:|\[[ xX]\](?:[ \t]|$)|\[![A-Za-z]+\])/.test(
      text,
    )
  ) {
    return 0;
  }
  const ordered = /^\d{1,9}(?=[.)](?:[ \t]|$))/.exec(text);
  if (ordered && !(continuation && Number(ordered[0]) !== 1)) return ordered[0].length;
  if (lineEnd && /^[-*_=](?:[ \t]*[-*_=])*[ \t]*$/.test(text)) return 0;
  // A table delimiter row would make the line above a table header.
  if (lineEnd && /^[|:-][-:| \t]*$/.test(text) && text.includes("-")) return 0;
  return -1;
}

function flanking(before: string, after: string): { left: boolean; right: boolean } {
  const beforeSpace = !before || isFlankingSpace(before);
  const afterSpace = !after || isFlankingSpace(after);
  const beforePunct = !!before && PUNCTUATION.test(before);
  const afterPunct = !!after && PUNCTUATION.test(after);
  return {
    left: !afterSpace && (!afterPunct || beforeSpace || beforePunct),
    right: !beforeSpace && (!beforePunct || afterSpace || afterPunct),
  };
}

/** Whether a run of `*` or `_` from `start` to `end` could open or close emphasis. */
function delimiterRunActive(text: string, start: number, end: number, ctx: TextContext): boolean {
  const before = start > 0 ? (text[start - 1] as string) : ctx.prev;
  const after = end < text.length ? (text[end] as string) : ctx.next;
  const { left, right } = flanking(before, after);
  if (text[start] === "*") return left || right;
  const beforePunct = !!before && PUNCTUATION.test(before);
  const afterPunct = !!after && PUNCTUATION.test(after);
  return (left && (!right || beforePunct)) || (right && (!left || afterPunct));
}

/** Positions in `text` to escape so no autolink starts there, even one running into `around`. */
function autolinkBreaks(text: string, around: TextContext["around"]): Set<number> {
  const before = around?.before ?? "";
  const line = before + text + (around?.after ?? "");
  const positions = new Set<number>();
  for (const found of line.matchAll(AUTOLINK_SHAPE)) {
    const at = found.index + found[0].length - (found[0].endsWith("@") ? 1 : 0) - before.length;
    if (at >= 0 && at < text.length) positions.add(at);
  }
  return positions;
}

function escapesAt(ch: string, text: string, i: number, ctx: TextContext): boolean {
  const { level } = ctx;
  switch (ch) {
    case "\\": {
      // What comes next is not always known as written (whitespace may become a reference).
      const next = text[i + 1] ?? ctx.next;
      return level === 2 || !next || next === "\n" || isAsciiPunct(next);
    }
    case "|":
      return ctx.table || level === 2;
    case "[":
    case "]":
      return ctx.brackets || level > 0;
    case "!": {
      // `!` before a link (or before what is not known yet) would make it an image.
      const after = text[i + 1] ?? ctx.next;
      return level === 2 || (level === 1 && (after === "[" || after === ""));
    }
    case "`":
    case "$":
      return level > 0;
    // `[^` opens a footnote reference when the note exists, even as the text of a link.
    case "^":
      return level > 0 && (text[i - 1] ?? ctx.prev) === "[";
    case "~":
      return level === 2 || (level === 1 && (text[i + 1] === "~" || text[i - 1] === "~"));
    case "<":
      return level === 2 || (level === 1 && TAG_START.test(text[i + 1] ?? ctx.next));
    case "&":
      return level === 2 || (level === 1 && ENTITY.test(text.slice(i)));
    default:
      return false;
  }
}

/** Whether every bracket of `text` pairs up, as link text and image alt may hold them. */
export function pairedBrackets(text: string): boolean {
  let depth = 0;
  for (const ch of text) {
    if (ch === "[") depth++;
    else if (ch === "]" && --depth < 0) return false;
  }
  return depth === 0;
}

/** `text` with the backslashes it needs in `ctx`. */
export function escapeText(text: string, ctx: TextContext): string {
  const forced = ctx.lineStart ? lineStartEscape(text, ctx.lineEnd, !!ctx.continuation) : -1;
  const breaks = ctx.level > 0 ? autolinkBreaks(text, ctx.around) : null;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (ch === "*" || ch === "_") {
      let end = i + 1;
      while (text[end] === ch) end++;
      const escaped =
        (forced >= i && forced < end) ||
        ctx.level === 2 ||
        (ctx.level === 1 && delimiterRunActive(text, i, end, ctx));
      out += (escaped ? `\\${ch}` : ch).repeat(end - i);
      i = end - 1;
      continue;
    }
    if (i === forced || breaks?.has(i) || escapesAt(ch, text, i, ctx)) out += "\\";
    out += ch;
  }
  return out;
}

/**
 * Numeric reference for whitespace the parser would otherwise strip at the edge of a line: a
 * cell is trimmed of any Unicode whitespace, a block and its lines only of spaces, tabs and
 * line breaks. A U+FEFF opening the file would be its byte order mark, so it is one too. A
 * vertical tab has none: its reference reads as U+FFFD.
 */
export function whitespaceEntity(ch: string, cell: boolean): string | null {
  const stripped = cell ? /^[^\S\v]$/u : /^[ \t\r\n\uFEFF]$/;
  return stripped.test(ch) ? `&#${ch.codePointAt(0)};` : null;
}
