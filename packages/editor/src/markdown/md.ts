import markdownIt, { type MarkdownIt } from "markdown-it";
import { captureSource } from "./rules/capture.ts";
import { footnoteDefinition, footnoteReference } from "./rules/footnote.ts";
import { mathBlock, mathInline } from "./rules/math.ts";
import { keepTooDeep } from "./rules/nesting.ts";
import { taskBoxes } from "./rules/task.ts";

/**
 * The markdown-it instance behind parsing: CommonMark + GFM tables, strikethrough and
 * autolinks, raw HTML, math, footnotes and reference definitions kept as tokens.
 * Links are not rewritten (no percent-encoding), so the source can be written back as typed.
 */
export const md: MarkdownIt = markdownIt({ html: true, linkify: true, typographer: false });

md.normalizeLink = (url) => url;
md.normalizeLinkText = (url) => url;

// Escapes and entities stay `text_special` tokens, which become the `literal` mark.
md.core.ruler.disable(["text_join", "replacements", "smartquotes", "strip_references"]);

// GitHub autolinks http(s)://, www. and e-mail addresses, nothing else.
md.linkify.set({ fuzzyLink: true, fuzzyIP: false, fuzzyEmail: true });
md.linkify.add("ftp:", null).add("//", null);
/**
 * Whether a link found at `index` of `text` holds a backtick that opens a code span: a run of
 * backticks that a run of the same length closes further on. Code spans come first (GFM), so
 * the URL ends before it; markdown-it's inline rule would read it as part of the URL.
 */
function opensCodeSpan(text: string, link: { index: number; raw: string }): boolean {
  const at = link.raw.indexOf("`");
  if (at < 0) return false;
  const run = /^`+/.exec(link.raw.slice(at))?.[0] as string;
  const rest = text.slice(link.index + at + run.length);
  return new RegExp(`(?:^|[^\`])${run}(?!\`)`).test(rest);
}

const match = md.linkify.match.bind(md.linkify);
md.linkify.match = (text) =>
  (match(text) ?? []).filter(
    (link) => (link.schema !== "" || /^www\./i.test(link.raw)) && !opensCodeSpan(text, link),
  );
// markdown-it asks this of the source of a whole block before looking at its texts, where an
// address that ends at the `_` closing its emphasis is not one: only `match` decides.
md.linkify.test = (text) => /:\/\/|www\.|@/i.test(text);
const matchAtStart = md.linkify.matchAtStart.bind(md.linkify);
md.linkify.matchAtStart = (text) => {
  const link = matchAtStart(text);
  return link && !opensCodeSpan(text, link) ? link : null;
};

md.block.ruler.before("fence", "math_block", mathBlock, {
  alt: ["paragraph", "reference", "blockquote", "list"],
});
md.block.ruler.before("reference", "footnote_definition", footnoteDefinition, {
  alt: ["paragraph", "reference"],
});
md.inline.ruler.before("backticks", "math_inline", mathInline);
md.inline.ruler.before("link", "footnote_reference", footnoteReference);
captureSource(md);
keepTooDeep(md);
taskBoxes(md);
