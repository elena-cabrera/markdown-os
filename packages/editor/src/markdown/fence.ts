/**
 * Longest run of `char` alone on a line of `text`, which would close a fence no longer than it.
 * Any indentation counts: written inside a container, a tab can stand for fewer columns.
 */
function longestClosing(text: string, char: string): number {
  let longest = 0;
  const pattern = char === "`" ? /^[ \t]*(`{3,})[ \t]*$/gm : /^[ \t]*(~{3,})[ \t]*$/gm;
  for (const found of text.matchAll(pattern))
    longest = Math.max(longest, (found[1] as string).length);
  return longest;
}

/**
 * The fence to open a block of `text` with: of the character of `fence` unless the info string
 * holds a backtick, at least as long as `fence` and longer than any line inside that would close it.
 */
export function openingFence(text: string, info: string, fence: string): string {
  let char = fence[0] === "~" ? "~" : "`";
  if (char === "`" && info.includes("`")) char = "~";
  const size = Math.max(char === fence[0] ? fence.length : 3, longestClosing(text, char) + 1, 3);
  return char.repeat(size);
}

/** A fenced code block, closed by `close` (by default the opening fence). */
export function fencedCode(text: string, info: string, fence: string, close?: string): string {
  const open = openingFence(text, info, fence);
  return `${open}${info}\n${text ? `${text}\n` : ""}${close ?? open}`;
}
