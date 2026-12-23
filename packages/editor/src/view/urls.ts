/** Schemes a link may use. Anything else (`javascript:`, `data:`, `file:`...) is refused. */
const allowedSchemes = new Set(["http:", "https:", "mailto:"]);

/** Scheme of `href` in lower case ("https:"), or null for a relative link. */
function schemeOf(href: string): string | null {
  // Browsers ignore control characters and whitespace inside a scheme ("java\tscript:").
  let compact = "";
  for (const char of href) if (char.charCodeAt(0) > 0x20) compact += char;
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  return match?.[1] ? `${match[1].toLowerCase()}:` : null;
}

/** A link target that may be stored in the document: relative, http(s) or mailto. */
export function isAllowedHref(href: string): boolean {
  const scheme = schemeOf(href);
  return scheme === null || allowedSchemes.has(scheme);
}

/** A link that may be handed to the system to open: absolute http(s) or mailto. */
export function isExternalHref(href: string): boolean {
  const scheme = schemeOf(href);
  return scheme !== null && allowedSchemes.has(scheme);
}
