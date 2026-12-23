import type { StateBlock, StateInline } from "markdown-it";

const DEFINITION = /^\[\^([^\]\s]+)\]:/;

/** Footnote labels defined in the document, stored in the markdown-it env. */
export function footnoteLabels(env: Record<string, unknown>): Set<string> {
  let labels = env.footnotes as Set<string> | undefined;
  if (!labels) {
    labels = new Set();
    env.footnotes = labels;
  }
  return labels;
}

function interrupts(state: StateBlock, line: number, endLine: number): boolean {
  const oldParentType = state.parentType;
  state.parentType = "paragraph";
  const interrupted = state.md.block.ruler
    .getRules("paragraph")
    .some((rule) => rule(state, line, endLine, true));
  state.parentType = oldParentType;
  return interrupted;
}

/**
 * Lines `[start, end)` without the definition's own indentation, the rest of each line's
 * indentation as the spaces the parser counted past the container's, so the text reads the
 * same alone and wherever its tabs were: a line indented enough to go on with the definition
 * still is.
 */
function definitionText(state: StateBlock, start: number, end: number): string {
  const lines: string[] = [];
  for (let line = start; line < end; line++) {
    const from = (state.bMarks[line] as number) + (state.tShift[line] as number);
    const text = state.src.slice(from, state.eMarks[line]);
    const indent =
      line === start ? 0 : Math.max(0, (state.sCount[line] as number) - state.blkIndent);
    lines.push(text.trim() === "" ? "" : " ".repeat(indent) + text);
  }
  return lines.join("\n");
}

/**
 * `[^label]: text` with its lazy and indented continuation lines. The definition is kept as
 * source (it has no visual equivalent in the editor), so only its extent matters here.
 */
export function footnoteDefinition(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  if ((state.sCount[startLine] as number) - state.blkIndent >= 4) return false;
  const start = (state.bMarks[startLine] as number) + (state.tShift[startLine] as number);
  const found = DEFINITION.exec(state.src.slice(start, state.eMarks[startLine]));
  if (!found) return false;
  if (silent) return true;

  let end = startLine + 1;
  for (let line = startLine + 1; line < endLine; line++) {
    if (state.isEmpty(line)) continue;
    const indent = (state.sCount[line] as number) - state.blkIndent;
    if (indent >= 4) {
      end = line + 1;
      continue;
    }
    const afterBlank = state.isEmpty(line - 1);
    if (afterBlank || ((state.sCount[line] as number) >= 0 && interrupts(state, line, endLine)))
      break;
    end = line + 1;
  }

  footnoteLabels(state.env).add(found[1] as string);
  const token = state.push("footnote_definition", "", 0);
  token.content = definitionText(state, startLine, end);
  token.map = [startLine, end];
  state.line = end;
  return true;
}

/** `[^label]`, only when the document defines that label. */
export function footnoteReference(state: StateInline, silent: boolean): boolean {
  // Silent runs only measure link labels: a reference is not a link, so link text may hold one.
  if (silent) return false;
  const { src, pos } = state;
  if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5e) return false;
  const end = src.indexOf("]", pos + 2);
  if (end < 0 || end >= state.posMax) return false;
  const label = src.slice(pos + 2, end);
  if (!label || /\s/.test(label) || !footnoteLabels(state.env).has(label)) return false;
  if (!silent) {
    const token = state.push("footnote_ref", "", 0);
    token.content = label;
  }
  state.pos = end + 1;
  return true;
}
