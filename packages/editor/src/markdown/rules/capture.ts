import type { MarkdownIt, StateInline } from "markdown-it";

type InlineRule = (state: StateInline, silent: boolean) => boolean;

function ruleFn(md: MarkdownIt, name: string): InlineRule {
  const rule = md.inline.ruler.__rules__.find((entry) => entry.name === name);
  if (!rule) throw new Error(`markdown-it has no inline rule "${name}"`);
  return rule.fn;
}

/** Source of a link or image as written, so `[t][label]` and `[t]` can be written back as such. */
export interface LinkSource {
  /** What follows the `[text]` part: `(dest "title")`, `[label]`, `[]` or nothing. */
  tail: string;
}

function captureLink(md: MarkdownIt, name: "link" | "image", tokenType: string): void {
  const rule = ruleFn(md, name);
  md.inline.ruler.at(name, (state, silent) => {
    const start = state.pos;
    const count = state.tokens.length;
    if (!rule(state, silent)) return false;
    if (silent) return true;
    const token = state.tokens.slice(count).find((t) => t.type === tokenType);
    if (token) {
      const labelStart = name === "image" ? start + 1 : start;
      const end = state.pos;
      const labelEnd = state.md.helpers.parseLinkLabel(state, labelStart, name === "link");
      state.pos = end;
      const source: LinkSource = { tail: state.src.slice(labelEnd + 1, end) };
      token.meta = { ...token.meta, source };
    }
    return true;
  });
}

/** Spaces ending `text`, counted from its end: a regex would scan all of it. */
function trailingSpaces(text: string): number {
  let i = text.length;
  while (i > 0 && text.charCodeAt(i - 1) === 0x20) i--;
  return text.length - i;
}

/** Records the exact markup of hard breaks: the trailing spaces, or a backslash. */
function captureBreaks(md: MarkdownIt): void {
  const newline = ruleFn(md, "newline");
  md.inline.ruler.at("newline", (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x0a) return false;
    const count = state.tokens.length;
    const spaces = trailingSpaces(state.pending);
    if (!newline(state, silent)) return false;
    const token = state.tokens[state.tokens.length - 1];
    if (!silent && state.tokens.length > count && token?.type === "hardbreak") {
      token.markup = " ".repeat(spaces);
    }
    return true;
  });
  const escapeRule = ruleFn(md, "escape");
  md.inline.ruler.at("escape", (state, silent) => {
    const count = state.tokens.length;
    if (!escapeRule(state, silent)) return false;
    const token = state.tokens[state.tokens.length - 1];
    if (!silent && state.tokens.length > count && token?.type === "hardbreak") token.markup = "\\";
    return true;
  });
}

/** Records a code span as written, padding included, which the token itself loses. */
function captureCode(md: MarkdownIt): void {
  const backticks = ruleFn(md, "backticks");
  md.inline.ruler.at("backticks", (state, silent) => {
    const start = state.pos;
    const count = state.tokens.length;
    if (!backticks(state, silent)) return false;
    const token = state.tokens[state.tokens.length - 1];
    if (!silent && state.tokens.length > count && token?.type === "code_inline") {
      token.meta = { source: state.src.slice(start, state.pos) };
    }
    return true;
  });
}

export function captureSource(md: MarkdownIt): void {
  captureCode(md);
  captureLink(md, "link", "link_open");
  captureLink(md, "image", "image");
  captureBreaks(md);
}
