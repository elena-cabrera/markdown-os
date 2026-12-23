/** Link and image attributes as markdown can hold them. */

/** A URL without its line breaks: no destination holds one, and a browser drops them from a URL. */
export function writableUrl(url: string): string {
  return url.replace(/[\r\n]+/g, "");
}

/**
 * Alt text with each line break and the whitespace around it as one line feed, which is how
 * markdown reads it back: a blank line would end the paragraph.
 */
export function writableAlt(alt: string): string {
  return alt.replace(/[ \t]*(?:\r\n|\r|\n)\s*/g, "\n");
}
