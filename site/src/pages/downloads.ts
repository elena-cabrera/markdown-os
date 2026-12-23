import { type Html, html } from "../html.ts";
import { appleIcon, windowsIcon } from "../icons.ts";
import { DESCRIPTION, page, type Site } from "../layout.ts";
import { type Installer, installers, type Release } from "../releases.ts";

const TITLE = "markdown-os releases";

function assetLink({ os, asset }: Installer): Html {
  const extension = asset.name.split(".").pop()?.toUpperCase();
  return html`<a class="btn" href="${asset.url}">${os === "mac" ? appleIcon : windowsIcon}${os === "mac" ? "macOS" : "Windows (64bit)"}<span class="ext">${extension}</span></a>`;
}

function releaseItem(release: Release): Html {
  return html`<article class="release">
<h2><a href="${release.url}">v${release.version}</a></h2>
<div class="actions">${installers(release).map(assetLink)}</div>
</article>`;
}

/** The installers are not signed by Apple or Microsoft, so each system stops the first launch. */
const firstLaunch = html`<section class="prose" aria-labelledby="first-launch">
<h2 id="first-launch">First launch</h2>
<h3>macOS</h3>
<ol>
<li>Open the disk image and drag Markdown-OS to Applications.</li>
<li>Open Markdown-OS. macOS says it could not verify the app. Click <strong>Done</strong>.</li>
<li>Open <strong>System Settings</strong>, then <strong>Privacy &amp; Security</strong>. Under Security, next to the message about Markdown-OS, click <strong>Open Anyway</strong>.</li>
<li>Confirm with Touch ID or your password. From then on the app opens normally.</li>
</ol>
<h3>Windows</h3>
<ol>
<li>Run the installer. If Windows shows <strong>Windows protected your PC</strong>, click <strong>More info</strong>, then <strong>Run anyway</strong>.</li>
</ol>
</section>`;

export function downloads(site: Site, releases: Release[]): string {
  const [latest, ...older] = releases;
  if (!latest) throw new Error("No release to list");
  const main = html`<div class="wrap releases">
<h1 class="sr-only">${TITLE}</h1>
${releaseItem(latest)}
${firstLaunch}
${older.map(releaseItem)}
</div>`;
  return page(site, { path: "/downloads", title: TITLE, description: DESCRIPTION }, main);
}
