import { formatValue, type Speed } from "../bench.ts";
import { type Html, html } from "../html.ts";
import { appleIcon, browserIcon, windowsIcon } from "../icons.ts";
import { picture } from "../images.ts";
import { page, type Site } from "../layout.ts";
import {
  OS_NAME,
  type Os,
  PYPI_URL,
  REPO_URL,
  SITE_URL,
  VERSION,
  WEB_APP_PATH,
} from "../product.ts";
import type { Download } from "../releases.ts";

const TITLE = "Markdown-OS: a fast Markdown editor for macOS, Windows and the web";
const DESCRIPTION =
  "Edit Markdown files as documents. Diagrams, math and tables render as you write, and saving leaves every line you did not touch exactly as it was. Free for macOS, Windows and the browser.";

const ICON: Record<Os, Html> = { mac: appleIcon, windows: windowsIcon };

function osLinks(downloads: Download[]): Html {
  return html`${downloads.map(
    (download, index) =>
      html`${index > 0 ? (index === downloads.length - 1 ? " and " : ", ") : null}<a href="${download.href}">${OS_NAME[download.os]}</a>`,
  )}`;
}

/** Download buttons for every installer plus the web app; html[data-os] picks the leader. */
function getIt(downloads: Download[], note: Html): Html {
  const has = (os: Os) => downloads.some((download) => download.os === os);
  const other = (os: Os) => downloads.filter((download) => download.os !== os);
  return html`<div class="get"${has("mac") ? html` data-mac` : null}${has("windows") ? html` data-windows` : null}>
<div class="actions">
${downloads.map(
  ({ os, href }) =>
    html`<a class="btn dl dl-${os}" href="${href}">${ICON[os]}Download for ${OS_NAME[os]}</a>`,
)}
<a class="btn web" href="${WEB_APP_PATH}">${browserIcon}Open in your browser</a>
</div>
<p class="note">${(["mac", "windows"] as const).map((os) =>
    has(os) && other(os).length > 0
      ? html`<span class="also also-${os === "mac" ? "windows" : "mac"}">Also for ${osLinks(other(os))}. </span>`
      : null,
  )}${downloads.length > 0 ? html`<span class="also also-desktop">Desktop app for ${osLinks(downloads)}. </span>` : null}${note}</p>
</div>`;
}

function speedSection(speed: Speed): Html {
  return html`<section class="wrap section speed" aria-labelledby="speed-title">
<div class="section-head">
<h2 id="speed-title">Measured against ${speed.beforeVersion}</h2>
<p>The same files on the same machine. Shorter is better.</p>
</div>
<table>
<thead class="sr-only"><tr><th scope="col">Test</th><th scope="col">Result</th></tr></thead>
<tbody>
${speed.rows.map((row) => {
  const share = (value: number) => (value / Math.max(row.before, row.after)).toFixed(4);
  return html`<tr>
<th scope="row" class="test">${row.label}</th>
<td class="result">
<div class="bar"><span class="version">${speed.beforeVersion}</span><span class="track"><span class="fill" style="--share: ${share(row.before)}"></span><span class="value">${formatValue(row.before, row.unit)}</span></span></div>
<div class="bar after"><span class="version">${VERSION}</span><span class="track"><span class="fill" style="--share: ${share(row.after)}"></span><span class="value">${formatValue(row.after, row.unit)}</span></span></div>
</td>
</tr>`;
})}
</tbody>
</table>
<p class="setup">${speed.setup.join(" ")} The benchmarks are in the <a href="${REPO_URL}">repository</a>, under bench.</p>
</section>`;
}

const FEATURES: [string, string][] = [
  ["Diagrams", "Mermaid, rendered in place, with zoom, pan and full screen."],
  ["Math", "Inline and block formulas, typeset with KaTeX."],
  ["Code", "Syntax highlighting, line numbers and a copy button."],
  ["Tables", "Edit cells in place. Column alignment is kept."],
  ["Task lists", "Check items off in the document."],
  ["Front matter", "YAML shown as properties you can edit."],
  ["Folders", "File tree, tabs, file search and an outline of headings."],
  ["Find", "Search the open document, with a count of matches."],
  ["Themes", "Six, from light and dark to Dracula and Nord."],
  ["PDF", "Export any document."],
  ["Focus mode", "Full screen, without the sidebar, tabs or top bar."],
];

function jsonLd(): object {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Markdown-OS",
    description: DESCRIPTION,
    url: `${SITE_URL}/`,
    downloadUrl: `${SITE_URL}/downloads`,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "macOS, Windows, Web browser",
    softwareVersion: VERSION,
    license: "https://www.apache.org/licenses/LICENSE-2.0",
    image: `${SITE_URL}/images/og-image.png`,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
}

export function home(site: Site, downloads: Download[], speed: Speed | null): string {
  const shot = (options: Parameters<typeof picture>[2]) => picture(site.images, site.url, options);
  const main = html`<section class="wrap hero" aria-labelledby="title">
<h1 id="title">Markdown, edited as a document.</h1>
<p class="lede">A fast editor for .md files on macOS, Windows and the web. Diagrams, math and tables render as you write, and your files stay plain Markdown, untouched wherever you did not edit.</p>
${getIt(downloads, html`Version ${VERSION}, free and open source. <a href="/downloads">Checksums and first launch</a>`)}
<figure class="shot">${shot({
    shots: [{ name: "phone", media: "(max-width: 600px)" }, { name: "editor" }],
    alt: "Markdown-OS with a project folder open: the file tree and outline on the left, an architecture document with properties, a Mermaid diagram and a table on the right.",
    sizes: "(max-width: 600px) min(390px, 100vw - 40px), min(1200px, 100vw - 80px)",
    priority: true,
  })}</figure>
</section>
${speed ? speedSection(speed) : null}
<section class="wrap section handles" aria-labelledby="handles-title">
<div>
<div class="section-head">
<h2 id="handles-title">Everything in the file, rendered</h2>
<p>Saving rewrites only the blocks you changed. List markers, line endings, spacing and front matter stay as they were, so a diff shows your edit and nothing else.</p>
</div>
<dl>${FEATURES.map(([term, text]) => html`<dt>${term}</dt><dd>${text}</dd>`)}</dl>
</div>
<figure class="detail">${shot({
    shots: [{ name: "details" }],
    alt: "A task list, a TypeScript code block with line numbers and a paragraph with inline math, as the editor shows them.",
    sizes: "(max-width: 900px) calc(100vw - 40px), 640px",
  })}</figure>
</section>
<section class="wrap section" aria-labelledby="places-title">
<h2 id="places-title">Desktop, browser or terminal</h2>
<ul class="places">
<li><h3>Desktop app</h3><p>Opens and saves the files on your disk, and opens .md files from Finder or File Explorer. For macOS 11 or later and Windows 10 or 11.</p><span class="links">${downloads.map(
    ({ os, href }) => html`<a href="${href}">${OS_NAME[os]}</a>`,
  )}</span></li>
<li><h3>Web app</h3><p>Nothing to install, and it works on phones. Documents are kept in this browser's storage and never uploaded.</p><span class="links"><a href="${WEB_APP_PATH}">Open in your browser</a></span></li>
<li><h3>Command line</h3><p>Serves a folder of Markdown files to your browser and saves them to disk.<code class="cmd">pip install markdown-os
markdown-os open ./notes</code></p><span class="links"><a href="${PYPI_URL}">PyPI</a></span></li>
</ul>
</section>
<section class="wrap section close" aria-labelledby="get-title">
<h2 id="get-title">Get <span class="name">Markdown-OS</span> ${VERSION}</h2>
${getIt(downloads, html`The installers are not signed yet. <a href="/downloads#first-launch">How to open them the first time</a>`)}
</section>`;
  return page(
    site,
    { path: "/", title: TITLE, description: DESCRIPTION, detectOs: true, jsonLd: jsonLd() },
    main,
  );
}
