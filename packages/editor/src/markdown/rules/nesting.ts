import type { MarkdownIt, StateBlock } from "markdown-it";

/**
 * Past markdown-it's nesting limit (`maxNesting`: 100 quotes, 50 lists) a container's lines are
 * skipped, so their text would be lost. They are read as one paragraph of text instead: still
 * shown, written back where it was and read again the same way.
 */
export function keepTooDeep(md: MarkdownIt): void {
  const tokenize = md.block.tokenize.bind(md.block);
  md.block.tokenize = (state: StateBlock, startLine: number, endLine: number) => {
    if (state.level < state.md.options.maxNesting) {
      tokenize(state, startLine, endLine);
      return;
    }
    const start = state.skipEmptyLines(startLine);
    state.line = endLine;
    if (start >= endLine || (state.sCount[start] ?? 0) < state.blkIndent) {
      state.line = start;
      return;
    }
    const map: [number, number] = [start, endLine];
    state.push("paragraph_open", "p", 1).map = map;
    const inline = state.push("inline", "", 0);
    // Trimmed as a paragraph is, of ASCII whitespace only.
    const lines = state.getLines(start, endLine, state.blkIndent, false);
    inline.content = lines.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
    inline.map = map;
    inline.children = [];
    state.push("paragraph_close", "p", -1);
  };
}
