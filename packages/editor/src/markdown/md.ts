import markdownIt, { type MarkdownIt } from "markdown-it";
import { captureSource } from "./rules/capture.ts";
import { footnoteDefinition, footnoteReference } from "./rules/footnote.ts";
import { mathBlock, mathInline } from "./rules/math.ts";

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
const match = md.linkify.match.bind(md.linkify);
md.linkify.match = (text) => {
  const links = match(text);
  return links?.filter((link) => link.schema !== "" || /^www\./i.test(link.raw)) ?? null;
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
