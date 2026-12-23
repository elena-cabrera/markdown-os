import { type Html, html } from "../html.ts";
import { appleIcon, chevronIcon, downloadIcon, githubIcon, windowsIcon } from "../icons.ts";
import { picture } from "../images.ts";
import { DESCRIPTION, page, type Site, TITLE } from "../layout.ts";
import { type Os, REPO_URL, SITE_URL, VERSION, WEB_APP_PATH } from "../product.ts";
import type { Download } from "../releases.ts";

const ICON: Record<Os, Html> = { mac: appleIcon, windows: windowsIcon };
const MENU_LABEL: Record<Os, string> = {
  mac: "Download for macOS",
  windows: "Download for Windows (64-bit)",
};

/** "Download" for the visitor's system (html[data-os] picks the link), and a menu with them all. */
function downloadButton(downloads: Download[]): Html {
  const has = (os: Os) => downloads.some((download) => download.os === os);
  return html`<div class="download"${has("mac") ? html` data-mac` : null}${has("windows") ? html` data-windows` : null}>
${downloads.map(
  ({ os, href }) => html`<a class="btn dl dl-${os}" href="${href}">${ICON[os]}Download</a>`,
)}
<a class="btn dl dl-any" href="/downloads">${downloadIcon}Download</a>
<details>
<summary class="btn" aria-label="Show download options">${chevronIcon}</summary>
<div class="menu">
${downloads.map(({ os, href }) => html`<a href="${href}">${ICON[os]}${MENU_LABEL[os]}</a>`)}
<a class="all" href="/downloads">${downloadIcon}All releases</a>
</div>
</details>
</div>`;
}

const FEATURES: [string, string][] = [
  [
    "Visualize Mermaid Diagrams",
    "Embed flowcharts, sequence diagrams, and more. Rendered live and easy to visualize with zoom and pan tools that are not available in basic IDE preview.",
  ],
  [
    "Interactive task lists",
    "Clickable checkboxes for task lists that work as you'd expect. Check items off directly in the editor without touching the raw markdown.",
  ],
  [
    "Syntax highlighting",
    "Code blocks with full syntax highlighting for 100+ languages. Every block includes a copy button, language label, and optional line numbers.",
  ],
  [
    "Automatic Table of Contents",
    "Auto-generated from your headings. Nested structure mirrors your document hierarchy with smooth scrolling navigation.",
  ],
  [
    "File tree & workspace",
    "Open entire directories at once. Browse with the file tree sidebar, search for files, and switch between up to 15 open tabs.",
  ],
  [
    "Color themes",
    "Six built-in themes including Dracula, Nord Light, Nord Dark, and Lofi. Switch with one click to match your preferences.",
  ],
];

function jsonLd(): object {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "markdown-os",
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

export function home(site: Site, downloads: Download[]): string {
  const shot = (options: Parameters<typeof picture>[2]) => picture(site.images, site.url, options);
  const main = html`<section class="wrap hero" aria-labelledby="title">
<h1 id="title">Read and edit <code>.md</code> files. Better than your IDE</h1>
<p class="lede">Local-first Markdown editor. Try it online, or download the desktop app.</p>
<div class="actions">
<a class="btn primary" href="${WEB_APP_PATH}">Try online</a>
${downloadButton(downloads)}
</div>
<a class="github" href="${REPO_URL}">${githubIcon}View on GitHub</a>
<figure class="shot">${shot({
    shots: [{ name: "phone", media: "(max-width: 600px)" }, { name: "editor" }],
    alt: "Markdown-OS app demo",
    sizes: "(max-width: 600px) min(390px, 100vw - 40px), min(1200px, 100vw - 80px)",
    priority: true,
  })}</figure>
</section>
<section class="wrap section features" aria-labelledby="features">
<div>
<div class="section-head">
<h2 id="features">Built for developers</h2>
<p>View and edit AI-generated .md files easily</p>
</div>
<ul>${FEATURES.map(([title, text]) => html`<li><h3>${title}</h3><p>${text}</p></li>`)}</ul>
</div>
<figure class="detail">${shot({
    shots: [{ name: "details" }],
    alt: "",
    sizes: "(max-width: 900px) calc(100vw - 40px), 640px",
  })}</figure>
</section>
<section class="wrap section cta" aria-labelledby="start">
<h2 id="start">Start using markdown-os</h2>
<p>The desktop app and CLI ship from the same release tags.</p>
<div class="actions">
<a class="btn primary" href="${WEB_APP_PATH}">Try online</a>
<a class="btn" href="/downloads">Download desktop app</a>
<a class="btn" href="${REPO_URL}">View on GitHub</a>
</div>
</section>`;
  return page(
    site,
    {
      path: "/",
      title: TITLE,
      description: DESCRIPTION,
      detectOs: true,
      codeFont: true,
      jsonLd: jsonLd(),
    },
    main,
  );
}
