/**
 * Raw HTML blocks opened by a comment, `<script>`, `<?` or the like run on, through blank lines
 * and the blocks after them, until a line holds their closing mark (CommonMark's HTML blocks of
 * types 1 to 5). Each opening, the closing it waits for, and the one to write.
 */
const RUNS_ON: readonly (readonly [RegExp, RegExp, (opening: RegExpExecArray) => string])[] = [
  [
    /^<(script|pre|style|textarea)(?=[ \t]|>|$)/i,
    /<\/(?:script|pre|style|textarea)>/i,
    (opening) => `</${(opening[1] as string).toLowerCase()}>`,
  ],
  [/^<!--/, /-->/, () => "-->"],
  [/^<\?/, /\?>/, () => "?>"],
  [/^<![A-Za-z]/, />/, () => ">"],
  [/^<!\[CDATA\[/, /\]\]>/, () => "]]>"],
];

/**
 * The line that closes raw HTML which runs on and has no closing mark, else null. Written after
 * it, the HTML ends there instead of taking in what follows, and renders the same.
 */
export function missingHtmlClose(html: string): string | null {
  const lines = html.split("\n");
  const first = (lines[0] as string).replace(/^[ \t]+/, "");
  for (const [open, close, mark] of RUNS_ON) {
    const opening = open.exec(first);
    if (opening) return lines.some((line) => close.test(line)) ? null : mark(opening);
  }
  return null;
}

/** Whether raw HTML runs on until a closing mark, which ends it on its line (written closed). */
export function runsOn(html: string): boolean {
  const first = (html.split("\n")[0] as string).replace(/^[ \t]+/, "");
  return RUNS_ON.some(([open]) => open.test(first));
}

/** Raw HTML with the closing line it lacks (see `missingHtmlClose`). */
export function closedHtml(html: string): string {
  const close = missingHtmlClose(html);
  return close === null ? html : `${html}\n${close}`;
}
