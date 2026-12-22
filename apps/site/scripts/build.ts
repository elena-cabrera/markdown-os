/**
 * Builds the public site into dist/: the landing, /downloads and the 404 page as static HTML,
 * hashed fonts and images under /assets, and the web app (packages/app/dist/web) under /app.
 * Fails when vercel.json would block an inline script or send a download to the wrong file.
 */
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSpeed } from "../src/bench.ts";
import { missingHashes, sitePolicy } from "../src/csp.ts";
import type { ImageManifest } from "../src/images.ts";
import type { Site } from "../src/layout.ts";
import { downloads } from "../src/pages/downloads.ts";
import { home } from "../src/pages/home.ts";
import { notFound } from "../src/pages/not-found.ts";
import { type Os, REPO, SITE_URL, STABLE_ASSET, VERSION } from "../src/product.ts";
import { landingDownloads, loadReleases } from "../src/releases.ts";

const siteDir = fileURLToPath(new URL("..", import.meta.url));
const repoDir = join(siteDir, "../..");
const out = join(siteDir, "dist");
const webApp = join(repoDir, "packages/app/dist/web");
const fonts = join(repoDir, "packages/app/src/assets/fonts");

const FONT_FILES = {
  INTER_400: join(fonts, "inter/inter-latin-400-normal.woff2"),
  INTER_600: join(fonts, "inter/inter-latin-600-normal.woff2"),
  MONO_400: join(fonts, "jetbrains-mono/jetbrains-mono-latin-400-normal.woff2"),
};

/** Copies `source` to /assets with a content hash in its name and returns its URL. */
async function addAsset(source: string): Promise<string> {
  const bytes = await readFile(source);
  const hash = createHash("sha256").update(bytes).digest("base64url").slice(0, 10);
  const name = `${basename(source, extname(source))}-${hash}${extname(source)}`;
  await writeFile(join(out, "assets", name), bytes);
  return `/assets/${name}`;
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

/** The web app with Vercel analytics, which only the hosted copy loads. */
async function copyWebApp(): Promise<string> {
  await cp(webApp, join(out, "app"), {
    recursive: true,
    filter: (path) => basename(path) !== "csp-hashes.json",
  }).catch(() => {
    throw new Error(`No web app in ${webApp}. Run pnpm --filter @markdown-os/app build:web first.`);
  });
  const indexPath = join(out, "app/index.html");
  const index = (await readFile(indexPath, "utf8")).replace(
    "</head>",
    '<meta name="description" content="Markdown-OS in your browser. Documents stay in this browser\'s storage.">\n' +
      '<script defer src="/_vercel/insights/script.js"></script>\n' +
      '<script defer src="/_vercel/speed-insights/script.js"></script>\n</head>',
  );
  await writeFile(indexPath, index);
  return index;
}

interface VercelConfig {
  redirects?: { source: string; destination: string }[];
}

function checkRedirects(config: VercelConfig): void {
  for (const os of Object.keys(STABLE_ASSET) as Os[]) {
    const target = `https://github.com/${REPO}/releases/latest/download/${STABLE_ASSET[os]}`;
    const rule = config.redirects?.find((redirect) => redirect.source === `/download/${os}`);
    if (rule?.destination !== target) {
      throw new Error(`vercel.json must redirect /download/${os} to ${target}`);
    }
  }
}

await rm(out, { recursive: true, force: true });
await mkdir(join(out, "assets"), { recursive: true });
await cp(join(siteDir, "public"), out, { recursive: true });

const fontUrls = {
  INTER_400: await addAsset(FONT_FILES.INTER_400),
  INTER_600: await addAsset(FONT_FILES.INTER_600),
  MONO_400: await addAsset(FONT_FILES.MONO_400),
};
const images = await readJson<ImageManifest>(join(siteDir, "images/manifest.json"));
const imageUrls = new Map<string, string>();
for (const file of await readdir(join(siteDir, "images"))) {
  if (file !== "manifest.json") imageUrls.set(file, await addAsset(join(siteDir, "images", file)));
}

/** A style sheet from src/ with comments and indentation removed and font URLs filled in. */
async function styles(file: string): Promise<string> {
  const text = (await readFile(join(siteDir, "src", file), "utf8"))
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\n\s*/g, "\n")
    .trim();
  return Object.entries(fontUrls).reduce(
    (css, [key, url]) => css.replaceAll(`"${key}"`, `"${url}"`),
    text,
  );
}

const site: Site = {
  url(file) {
    const url = imageUrls.get(file);
    if (!url) throw new Error(`Missing image ${file}; run the capture script`);
    return url;
  },
  css: await styles("site.css"),
  codeFontCss: await styles("code-font.css"),
  preload: [fontUrls.INTER_400, fontUrls.INTER_600],
  detectOs: (await readFile(join(siteDir, "src/detect-os.js"), "utf8")).trim(),
  images,
};

const releases = await loadReleases();
if (
  !releases.some((release) => release.version === VERSION) &&
  process.env.VERCEL_ENV === "production"
) {
  throw new Error(
    `${VERSION} has no published release yet; its download buttons would lead nowhere`,
  );
}
const speed = await loadSpeed(releases, VERSION);
const pages: Record<string, string> = {
  "index.html": home(site, landingDownloads(releases, VERSION), speed),
  "downloads.html": downloads(site, releases),
  "404.html": notFound(site),
};
for (const [file, content] of Object.entries(pages)) await writeFile(join(out, file), content);
await writeFile(
  join(out, "robots.txt"),
  `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`,
);
await writeFile(
  join(out, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[
    "/",
    "/downloads",
    "/app/",
  ]
    .map((path) => `  <url><loc>${SITE_URL}${path}</loc></url>`)
    .join("\n")}\n</urlset>\n`,
);
pages["app/index.html"] = await copyWebApp();

const vercel = await readJson<VercelConfig & Parameters<typeof sitePolicy>[0]>(
  join(repoDir, "vercel.json"),
);
const missing = missingHashes(sitePolicy(vercel), pages);
if (missing.length > 0) {
  throw new Error(
    `The Content-Security-Policy in vercel.json would block:\n  ${missing.join("\n  ")}\nAdd these hashes to its script-src.`,
  );
}
checkRedirects(vercel);
console.log(
  `Site built: ${Object.keys(pages).length} pages, ${releases.length} releases, ${speed?.rows.length ?? 0} speed rows`,
);
