import { type Html, html } from "../html.ts";
import { page, type Site } from "../layout.ts";
import { OS_NAME, type Os, REQUIREMENTS, WEB_APP_PATH } from "../product.ts";
import { type Installer, installers, type Release } from "../releases.ts";

const TITLE = "Download Markdown-OS for macOS and Windows";
const DESCRIPTION =
  "Installers for macOS and Windows with sizes and SHA-256 checksums, first-launch steps, the command line tool and every earlier version.";

export function megabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

function longDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function describe({ kind, asset }: Installer): string {
  const name = asset.name.toLowerCase();
  if (kind === "dmg") {
    return name.includes("universal") ? "Disk image for Apple silicon and Intel" : "Disk image";
  }
  if (kind === "zip") return "Zip archive";
  return name.includes("x64") ? "Installer for 64-bit PCs" : "Installer";
}

function installerCard(installer: Installer): Html {
  return html`<li class="installer">
<div><h2>${OS_NAME[installer.os]}</h2><p>${describe(installer)}, ${megabytes(installer.asset.size)}</p></div>
<a class="btn primary" href="${installer.asset.url}">Download<span class="sr-only"> for ${OS_NAME[installer.os]}</span></a>
${installer.asset.sha256 ? html`<p class="sum">SHA-256 <code>${installer.asset.sha256}</code></p>` : null}
</li>`;
}

/** Says plainly that `latest` has no installer for `os`, and offers the newest one that does. */
function missingCard(latest: Release, os: Os, older: Release[]): Html {
  const previous = older.find((release) => installers(release).some((found) => found.os === os));
  const installer = previous && installers(previous).find((found) => found.os === os);
  return html`<li class="installer missing-os">
<div><h2>${OS_NAME[os]}</h2><p>Version ${latest.version} has no ${OS_NAME[os]} installer.${previous ? ` The newest one is version ${previous.version}.` : null}</p></div>
${installer ? html`<a class="btn" href="${installer.asset.url}">Download ${previous?.version}<span class="sr-only"> for ${OS_NAME[os]}</span></a>` : null}
</li>`;
}

function latestBlock(latest: Release, older: Release[]): Html {
  const available = installers(latest);
  return html`<ul class="installers">${(["mac", "windows"] as const).map((os) => {
    const installer = available.find((found) => found.os === os);
    return installer ? installerCard(installer) : missingCard(latest, os, older);
  })}</ul>`;
}

function cell(release: Release, os: Os): Html {
  const found = installers(release).find((installer) => installer.os === os);
  if (!found) return html`<td class="none">Not built</td>`;
  const extension = found.kind === "dmg" ? ".dmg" : found.kind === "zip" ? ".zip" : ".exe";
  return html`<td><a href="${found.asset.url}">${extension}</a>, ${megabytes(found.asset.size)}</td>`;
}

function olderTable(releases: Release[]): Html {
  return html`<table class="releases">
<thead><tr><th scope="col">Version</th><th scope="col" class="date">Released</th><th scope="col">macOS</th><th scope="col">Windows</th></tr></thead>
<tbody>${releases.map(
    (release) =>
      html`<tr><th scope="row"><a href="${release.url}">${release.version}</a></th><td class="date">${longDate(release.date)}</td>${cell(release, "mac")}${cell(release, "windows")}</tr>`,
  )}</tbody>
</table>`;
}

export function downloads(site: Site, releases: Release[]): string {
  const [latest, ...older] = releases;
  if (!latest) throw new Error("No release to list");
  const main = html`<section class="wrap page-head" aria-labelledby="title">
<h1 id="title">Download Markdown-OS</h1>
<p>Version ${latest.version}, released ${longDate(latest.date)}. <a href="${latest.url}">Release on GitHub</a></p>
${latestBlock(latest, older)}
<p>Or <a href="${WEB_APP_PATH}">open it in your browser</a>, with nothing to install.</p>
</section>
<div class="wrap doc">
<div class="prose">
<section class="section" aria-labelledby="requirements">
<h2 id="requirements">System requirements</h2>
<ul>
<li><strong>macOS:</strong> ${REQUIREMENTS.mac}.</li>
<li><strong>Windows:</strong> ${REQUIREMENTS.windows}. Installs for your user account, without administrator rights. On Windows 10 without Microsoft Edge WebView2, the installer downloads it.</li>
<li><strong>Web app:</strong> a recent version of Chrome, Edge or Safari.</li>
</ul>
</section>
<section class="section" aria-labelledby="first-launch">
<h2 id="first-launch">First launch</h2>
<p>The installers are not signed with an Apple or Microsoft certificate yet, so each system asks once before it opens Markdown-OS.</p>
<h3>macOS</h3>
<ol>
<li>Open the disk image and drag Markdown-OS to Applications.</li>
<li>Open Markdown-OS. macOS says it could not verify the app. Click <strong>Done</strong>.</li>
<li>Open <strong>System Settings</strong>, then <strong>Privacy &amp; Security</strong>. Under Security, next to the message about Markdown-OS, click <strong>Open Anyway</strong>. The button stays for about an hour after the first attempt.</li>
<li>Confirm when macOS asks again, with Touch ID or your password. From then on the app opens normally.</li>
</ol>
<p>Later versions install from the app itself, with <strong>Update and restart</strong>, and open without these steps.</p>
<p>If you prefer Terminal, this does the same:</p>
<code class="cmd">xattr -dr com.apple.quarantine /Applications/Markdown-OS.app</code>
<h3>Windows</h3>
<ol>
<li>Run the installer. If Windows shows <strong>Windows protected your PC</strong>, click <strong>More info</strong>, then <strong>Run anyway</strong>.</li>
<li>Follow the installer. Markdown-OS is then in the Start menu.</li>
</ol>
<p>Smart App Control, which some new Windows 11 installations turn on, blocks unsigned apps and offers no way to run them. On those PCs, use the web app until the installer is signed.</p>
<h3>Check a download</h3>
<p>Compare the SHA-256 above with the one your computer calculates.</p>
<code class="cmd">shasum -a 256 ~/Downloads/markdown-os-*.dmg</code>
<code class="cmd">Get-FileHash $HOME\\Downloads\\markdown-os-*.exe</code>
</section>
<section class="section" aria-labelledby="cli">
<h2 id="cli">Command line</h2>
<p>The <code>markdown-os</code> command serves a folder or a single file to your browser and saves to disk. It needs Python 3 to install, from PyPI:</p>
<code class="cmd">pip install markdown-os</code>
<p>or, with uv:</p>
<code class="cmd">uv tool install markdown-os</code>
<p>Then open a folder, or the editor that keeps files in the browser:</p>
<code class="cmd">markdown-os open ./notes
markdown-os web</code>
</section>
</div>
${
  older.length > 0
    ? html`<section class="section" aria-labelledby="older">
<h2 id="older">Earlier versions</h2>
<details>
<summary>Show all ${older.length}</summary>
${olderTable(older)}
</details>
</section>`
    : null
}
</div>`;
  return page(
    site,
    { path: "/downloads", title: TITLE, description: DESCRIPTION, codeFont: true },
    main,
  );
}
