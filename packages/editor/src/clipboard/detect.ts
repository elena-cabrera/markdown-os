const blockSyntax = /^ {0,3}(#{1,6}\s|>\s?|[-*+]\s+\S|\d{1,9}[.)]\s+\S|```|~~~|\|.*\|\s*$|\$\$)/m;
const inlineSyntax =
  /\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\s]+\)|!\[[^\]\n]*\]\([^)\s]+\)|`[^`\n]+`/;

/** True when plain text clearly is markdown, so pasting it should give formatted content. */
export function looksLikeMarkdown(text: string): boolean {
  return blockSyntax.test(text) || inlineSyntax.test(text);
}

const richTags = /<(p|h[1-6]|ul|ol|li|table|blockquote|pre|strong|b|em|i|a|img|code|del|s)[\s>]/i;

/**
 * True when clipboard HTML carries structure. Editors such as VS Code put plain text styled
 * with spans in `text/html`; that is better pasted from `text/plain`.
 */
export function isRichHtml(html: string): boolean {
  return richTags.test(html);
}
