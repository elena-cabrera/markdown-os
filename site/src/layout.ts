import { type Html, html, raw } from "./html.ts";
import { logo } from "./icons.ts";
import type { ImageManifest } from "./images.ts";
import { LICENSE_URL, PYPI_URL, REPO_URL, SITE_URL, VERSION, WEB_APP_PATH } from "./product.ts";

/*
 * The words on the landing and in its metadata are the author's own. Change them only when asked.
 */
export const TITLE = "markdown-os — Local-first Markdown editor for developers";
export const DESCRIPTION =
  "markdown-os is a local-first Markdown editor for developers. Open and edit .md files in your browser with Mermaid diagrams, file tree navigation, task lists, and syntax highlighting.";

/** What every page needs from the build: hashed asset URLs and the shared inline code. */
export interface Site {
  /** URL of a file in images/. */
  url(file: string): string;
  css: string;
  /** The @font-face of the code font, for pages that set `codeFont`. */
  codeFontCss: string;
  /** URLs of the font files the first paint uses. */
  preload: string[];
  detectOs: string;
  images: ImageManifest;
}

export interface PageMeta {
  path: string;
  title: string;
  description: string;
  /** Runs the OS detection before the first paint, for pages with download buttons. */
  detectOs?: boolean;
  /** Code on the page is set in JetBrains Mono rather than its metric-matched fallback. */
  codeFont?: boolean;
  jsonLd?: object;
  noindex?: boolean;
}

function head(site: Site, meta: PageMeta): Html {
  const canonical = `${SITE_URL}${meta.path}`;
  const image = `${SITE_URL}/images/og-image.png`;
  const video = `${SITE_URL}/images/og-video.mp4`;
  return html`<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${meta.title}</title>
<meta name="description" content="${meta.description}">
${meta.noindex ? html`<meta name="robots" content="noindex">` : html`<link rel="canonical" href="${canonical}">`}
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f5f5f5" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#121212" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${site.preload.map((url) => html`<link rel="preload" href="${url}" as="font" type="font/woff2" crossorigin>`)}
${meta.detectOs ? html`<script>${raw(site.detectOs)}</script>` : null}
<style>${raw(meta.codeFont ? `${site.codeFontCss}\n${site.css}` : site.css)}</style>
<meta property="og:type" content="website">
<meta property="og:site_name" content="markdown-os">
<meta property="og:title" content="${meta.title}">
<meta property="og:description" content="${meta.description}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The Markdown-OS editor with a document open">
<meta property="og:video" content="${video}">
<meta property="og:video:secure_url" content="${video}">
<meta property="og:video:type" content="video/mp4">
<meta property="og:video:width" content="1200">
<meta property="og:video:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${meta.title}">
<meta name="twitter:description" content="${meta.description}">
<meta name="twitter:image" content="${image}">${meta.jsonLd ? html`<script type="application/ld+json">${raw(JSON.stringify(meta.jsonLd).replace(/</g, "\\u003c"))}</script>` : null}
<script defer src="/_vercel/insights/script.js"></script>
<script defer src="/_vercel/speed-insights/script.js"></script>
</head>`;
}

function header(path: string): Html {
  return html`<header class="wrap top">
<a class="brand" href="/">${logo}<span>markdown-os</span></a>
<nav aria-label="Primary">${
    path === "/"
      ? html`<a class="btn primary" href="${WEB_APP_PATH}">Try online</a>`
      : html`<a class="back" href="/">← Back to homepage</a>`
  }</nav>
</header>`;
}

function footer(): Html {
  return html`<footer class="wrap foot">
<p><span>markdown-os</span> · CLI-driven markdown editor · v${VERSION}</p>
<ul>
<li><a href="${REPO_URL}">GitHub</a></li>
<li><a href="${PYPI_URL}">PyPI</a></li>
<li><a href="${LICENSE_URL}">License</a></li>
</ul>
</footer>`;
}

export function page(site: Site, meta: PageMeta, main: Html): string {
  return `<!doctype html>
<html lang="en">
${head(site, meta)}
<body>
<a class="skip" href="#main">Skip to content</a>
${header(meta.path)}
<main id="main">
${main}
</main>
${footer()}
</body>
</html>
`;
}
