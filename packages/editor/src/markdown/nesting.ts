import type { Token } from "markdown-it";
import type { Mark } from "prosemirror-model";

/**
 * Which of several marks over the same text goes outside. A document keeps no order of marks, so
 * they are written in the usual one, outermost first; a mark the author had inside one that
 * usually goes inside it (`[**a**](b)`, `**_a_**`) names it in its `inside` attribute.
 */
const USUAL = ["em", "strong", "strike", "link", "html_tag"];

/** Negative when `a` goes outside `b`, both over the same text. */
export function outerFirst(a: Mark, b: Mark): number {
  const [nameA, nameB] = [a.type.name, b.type.name];
  if (wrappers(a).includes(nameB)) return 1;
  if (wrappers(b).includes(nameA)) return -1;
  return USUAL.indexOf(nameA) - USUAL.indexOf(nameB);
}

function wrappers(mark: Mark): string[] {
  return ((mark.attrs.inside as string | null | undefined) ?? "").split(" ");
}

const MARK_OF: Record<string, string> = {
  em_open: "em",
  strong_open: "strong",
  s_open: "strike",
  link_open: "link",
};

interface Span {
  name: string;
  /** Its opening token, and where that and its closing one are among those that count. */
  index: number;
  from: number;
  to: number;
  /** The mark right around this one, over the same text. */
  outer: Span | null;
}

/** Emphasis leaves the delimiters it used as empty text. */
const unused = (token: Token) => token.type === "text" && token.content === "";

/** Whether any mark may open right where another does: most text has none. */
function nests(tokens: readonly Token[]): boolean {
  let opened = false;
  for (const token of tokens) {
    if (unused(token)) continue;
    const opens = token.type === "html_inline" || token.type in MARK_OF;
    if (opens && opened) return true;
    opened = opens;
  }
  return false;
}

/**
 * The `inside` attribute of the marks `tokens` open, by the index of the opening token.
 * `tagEnd` gives the index of the tag closing the HTML tag at an index, when they make a mark.
 */
export function insideAttrs(
  tokens: readonly Token[],
  tagEnd: (index: number) => number | null,
): ReadonlyMap<number, string> {
  const found = new Map<number, string>();
  if (!nests(tokens)) return found;
  const counted = tokens.flatMap((token, i) => (unused(token) ? [] : [i]));
  const spans: Span[] = [];
  const open: Span[] = [];
  const tagEnds = new Set<number>();
  let last: Span | null = null;
  counted.forEach((index, at) => {
    const token = tokens[index] as Token;
    const end = token.type === "html_inline" ? tagEnd(index) : null;
    if (end !== null) tagEnds.add(end);
    const name = end === null ? MARK_OF[token.type] : "html_tag";
    if (name) open.push({ name, index, from: at, to: -1, outer: null });
    else if (token.nesting === -1 || tagEnds.has(index)) {
      const span = open.pop();
      if (!span) return;
      span.to = at;
      if (last?.from === span.from + 1 && last.to === at - 1) last.outer = span;
      last = span;
      spans.push(span);
    }
  });
  for (const span of spans) {
    const around: string[] = [];
    for (let outer = span.outer; outer; outer = outer.outer)
      if (USUAL.indexOf(outer.name) > USUAL.indexOf(span.name)) around.push(outer.name);
    if (around.length) found.set(span.index, around.join(" "));
  }
  return found;
}
