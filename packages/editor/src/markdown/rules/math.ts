import type { StateBlock, StateInline } from "markdown-it";

const DOLLAR = 0x24;
const BACKSLASH = 0x5c;

function isWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

/**
 * Display math: `$$` on its own line up to a line ending in `$$`, or `$$tex$$` on one line.
 * Without a closing `$$` the lines are not math.
 */
export function mathBlock(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  if ((state.sCount[startLine] as number) - state.blkIndent >= 4) return false;
  const start = (state.bMarks[startLine] as number) + (state.tShift[startLine] as number);
  const firstLine = state.src.slice(start, state.eMarks[startLine]).trimEnd();
  if (!firstLine.startsWith("$$")) return false;

  let last = startLine;
  const singleLine = firstLine.length > 4 && firstLine.endsWith("$$");
  if (!singleLine) {
    for (last = startLine + 1; last < endLine; last++) {
      const begin = (state.bMarks[last] as number) + (state.tShift[last] as number);
      const end = state.eMarks[last] as number;
      // A blank line ends it, as in TeX: a `$$` further down cannot claim the text in between.
      if (begin >= end || (state.sCount[last] as number) < state.blkIndent) return false;
      if (state.src.slice(begin, end).trimEnd().endsWith("$$")) break;
    }
    if (last >= endLine) return false;
  }
  if (silent) return true;

  const raw = state.getLines(startLine, last + 1, state.blkIndent, false).trim();
  const token = state.push("math_block", "math", 0);
  token.content = raw
    .slice(2, -2)
    .replace(/^[ \t]*\n/, "")
    .replace(/\n[ \t]*$/, "");
  token.map = [startLine, last + 1];
  state.line = last + 1;
  return true;
}

/**
 * Index of the `$` closing inline math opened at `start`, or -1. The next unescaped `$` must
 * close it: not after whitespace and not before a digit.
 */
function closingDollar(src: string, start: number, max: number): number {
  for (let pos = start + 1; pos < max; pos++) {
    const code = src.charCodeAt(pos);
    if (code === BACKSLASH) {
      pos++;
      continue;
    }
    if (code !== DOLLAR) continue;
    const before = src.charCodeAt(pos - 1);
    const after = pos + 1 < max ? src.charCodeAt(pos + 1) : -1;
    return isWhitespace(before) || isDigit(after) ? -1 : pos;
  }
  return -1;
}

/**
 * Inline math: `$tex$` (no space inside the dollars, no digit right after the closing one,
 * so `$5 and $10` is text), `$$tex$$` and GitHub's `` $`tex`$ ``.
 */
export function mathInline(state: StateInline, silent: boolean): boolean {
  const { src, pos, posMax } = state;
  if (src.charCodeAt(pos) !== DOLLAR) return false;
  let delim = "$";
  let texStart = pos + 1;
  let texEnd: number;
  if (src.startsWith("$`", pos)) {
    delim = "$`";
    texStart = pos + 2;
    texEnd = src.indexOf("`$", texStart);
    if (texEnd >= posMax) texEnd = -1;
  } else if (src.charCodeAt(pos + 1) === DOLLAR) {
    delim = "$$";
    texStart = pos + 2;
    texEnd = src.indexOf("$$", texStart);
    if (texEnd >= posMax) texEnd = -1;
  } else {
    const first = src.charCodeAt(texStart);
    if (texStart >= posMax || isWhitespace(first)) return false;
    texEnd = closingDollar(src, pos, posMax);
  }
  if (texEnd <= texStart) return false;
  if (!silent) {
    const token = state.push("math_inline", "math", 0);
    token.content = src.slice(texStart, texEnd);
    token.markup = delim;
  }
  state.pos = texEnd + (delim === "$" ? 1 : 2);
  return true;
}
